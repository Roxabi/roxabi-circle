/**
 * Holder operations on the Better Auth mount (ADR-0031 D4, D6, D8): `list`, `request` and `prove`.
 * Composed only through the internal Kit composition; no public option reaches them before the
 * whole lifecycle ships (ADR-0031 D9).
 *
 * Each accepts only the holder's own browser session: a request with an `Authorization` header,
 * under Impersonation or under Organization representation is refused. Errors and logs carry
 * stable codes and User ids, never an address, token or link (D10).
 */
import { AppError } from '@kit/core'
import { assertSafeTokenHref, isValidMailboxAddress, type TokenHrefPolicy } from '@kit/email'
import type { BetterAuthPlugin } from 'better-auth'
import {
  APIError,
  createAuthEndpoint,
  freshSessionMiddleware,
  sessionMiddleware,
} from 'better-auth/api'
import { generateRandomString } from 'better-auth/crypto'
import * as z from 'zod'
import type { AuthEmailConfig, AuthEmailPort } from '../auth-email'
import { hashApiKey } from '../keys'
import { BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS } from '../repos/ba-throttle'
import type { KitRepoDb } from '../repos/db-type'
import { listUserLoginAddresses } from '../repos/login-addresses'
import { assertRateLimit } from '../repos/rate-limit'
import {
  ADDRESS_PROOF_EXPIRES_IN_SEC,
  type AddressProofRenderer,
  sendAddressProofMail,
} from './proof-mail'
import {
  completeLoginAddressProof,
  isDelegatedSession,
  loginAddressProofDigest,
  readLoginAddressState,
  recordLoginAddressRequest,
} from './requests'
import { loginAddressKey } from './schema'

/** Proof sends per holder per {@link BA_THROTTLE_WINDOW_MS}, across addresses and sessions (D8). */
export const LOGIN_ADDRESS_PROOF_LIMIT = 5

export type LoginAddressProofOptions = {
  /** Dedicated proof renderer; the Kit template otherwise. `emailConfig.render` never gets a proof. */
  renderProof?: AddressProofRenderer
}

type Dependencies = {
  db: KitRepoDb
  emailPort: AuthEmailPort
  emailConfig: AuthEmailConfig
  tokenHref: TokenHrefPolicy
}

type HolderContext = {
  headers?: Headers
  context: { session: { session: { id: string }; user: { id: string } } }
}

function refuse(
  status: 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'FAILED_DEPENDENCY',
  code: string,
  message: string,
): APIError {
  return new APIError(status, { code, message })
}

/** The signed-in holder, acting for themself through a browser session (D6). */
async function holder(ctx: HolderContext, db: KitRepoDb): Promise<string> {
  if (ctx.headers?.has('authorization')) {
    throw new APIError('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Unauthorized' })
  }
  const { session, user } = ctx.context.session
  if (await isDelegatedSession(db, session.id)) {
    throw refuse('FORBIDDEN', 'HOLDER_SESSION_REQUIRED', 'Only the holder can manage addresses')
  }
  return user.id
}

async function ownAddresses(db: KitRepoDb, userId: string) {
  const own = await listUserLoginAddresses(db, userId)
  // A User without its primary row means the set is not in force: fail closed (D10).
  if (!own) throw new Error('login address store unavailable')
  return own
}

const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

/**
 * Syntactically valid for a proof (D6 `ADDRESS_INVALID`): the transport's mailbox syntax, no empty
 * dot-separated part on either side, and a host of two or more letter-digit-hyphen labels.
 */
function sendable(address: string): boolean {
  if (!isValidMailboxAddress(address)) return false
  const at = address.lastIndexOf('@')
  const host = address.slice(at + 1).split('.')
  return (
    address
      .slice(0, at)
      .split('.')
      .every((part) => part.length > 0) &&
    host.length > 1 &&
    host.every((label) => HOST_LABEL.test(label))
  )
}

/** The normalized address the holder may request now, and its kind (D3, D4 items 1 and 2). */
async function requestable(db: KitRepoDb, userId: string, email: string) {
  // D3 trims before anything else; the supported set then needs printable ASCII.
  const trimmed = email.trim()
  const address = sendable(trimmed) ? loginAddressKey(trimmed) : null
  if (address === null) throw refuse('BAD_REQUEST', 'ADDRESS_INVALID', 'The address is not valid')
  const own = await ownAddresses(db, userId)
  if (!own.primary.verified) {
    if (address === own.primary.address) return { address, kind: 'primary' as const }
    throw refuse('FORBIDDEN', 'PRIMARY_NOT_VERIFIED', 'Verify the primary address first')
  }
  if (
    address === own.primary.address ||
    own.secondaries.some((secondary) => secondary.address === address)
  ) {
    throw refuse('CONFLICT', 'ADDRESS_ALREADY_HELD', 'The address is already verified')
  }
  return { address, kind: 'secondary' as const }
}

/** The App confirmation page with the token, held to the token-link origin policy. */
function proofLink(callbackURL: string, baseURL: string, token: string, policy: TokenHrefPolicy) {
  try {
    const link = new URL(callbackURL, baseURL)
    link.searchParams.set('token', token)
    return assertSafeTokenHref(link.href, policy)
  } catch {
    throw refuse('FORBIDDEN', 'INVALID_CALLBACK_URL', 'Invalid callbackURL')
  }
}

/**
 * Spends the holder's proof budget, then the e-mail bucket of the requested address that sign-in
 * mail shares (D8). The front throttle never lists this route, which only the opt-in mounts.
 */
async function spendProofBudgets(db: KitRepoDb, userId: string, address: string): Promise<void> {
  try {
    await assertRateLimit(
      db,
      `ba-auth-address-proof:${userId}`,
      LOGIN_ADDRESS_PROOF_LIMIT,
      BA_THROTTLE_WINDOW_MS,
    )
    const recipient = `ba-auth-email:${await hashApiKey(address)}`
    await assertRateLimit(db, recipient, BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS)
  } catch (error) {
    if (!(error instanceof AppError && error.code === 'RATE_LIMITED')) throw error
    const { retryAfterSeconds } = (error.details ?? {}) as { retryAfterSeconds?: number }
    throw new APIError(
      'TOO_MANY_REQUESTS',
      { code: 'RATE_LIMITED', message: 'Too many requests' },
      { 'retry-after': String(retryAfterSeconds ?? Math.ceil(BA_THROTTLE_WINDOW_MS / 1000)) },
    )
  }
}

export function loginAddressProofPlugin(options: LoginAddressProofOptions, deps: Dependencies) {
  const { db } = deps
  return {
    id: 'kit-login-address-proofs',
    endpoints: {
      listLoginAddresses: createAuthEndpoint(
        '/login-addresses',
        { method: 'GET', use: [sessionMiddleware], requireHeaders: true },
        async (ctx) => {
          const userId = await holder(ctx, db)
          const state = await readLoginAddressState(db, userId, Date.now())
          // A User without its primary row means the set is not in force: fail closed (D10).
          if (!state) throw new Error('login address store unavailable')
          return ctx.json(state)
        },
      ),
      requestLoginAddress: createAuthEndpoint(
        '/login-addresses/request',
        {
          method: 'POST',
          use: [freshSessionMiddleware],
          requireHeaders: true,
          body: z.object({ email: z.string(), callbackURL: z.string() }),
        },
        async (ctx) => {
          const userId = await holder(ctx, db)
          const { address, kind } = await requestable(db, userId, ctx.body.email)
          const token = generateRandomString(32, 'a-z', 'A-Z', '0-9')
          const url = proofLink(ctx.body.callbackURL, ctx.context.baseURL, token, deps.tokenHref)
          await spendProofBudgets(db, userId, address)
          const proof = await loginAddressProofDigest(token)
          const expiresAt = Date.now() + ADDRESS_PROOF_EXPIRES_IN_SEC * 1000
          try {
            await sendAddressProofMail(deps.emailPort, {
              email: address,
              url,
              emailConfig: deps.emailConfig,
              render: options.renderProof,
              ...deps.tokenHref,
            })
          } catch {
            // Recorded only once sent: a refused or failed send leaves no redeemable request and
            // keeps the earlier one (D4 item 6). A 4xx, so the mount keeps the code (D6).
            console.warn(
              JSON.stringify({ level: 'warn', msg: 'login_address_proof_send_failed', userId }),
            )
            throw refuse('FAILED_DEPENDENCY', 'ADDRESS_PROOF_SEND_FAILED', 'The proof was not sent')
          }
          await recordLoginAddressRequest(db, { userId, address, kind, proof, expiresAt })
          return ctx.json({ pending: { address, kind, expiresAt } })
        },
      ),
      proveLoginAddress: createAuthEndpoint(
        '/login-addresses/prove',
        {
          method: 'POST',
          use: [sessionMiddleware],
          requireHeaders: true,
          body: z.object({ token: z.string().min(1).max(256) }),
        },
        async (ctx) => {
          const userId = await holder(ctx, db)
          const outcome = await completeLoginAddressProof(db, {
            userId,
            proof: await loginAddressProofDigest(ctx.body.token),
            now: Date.now(),
          })
          if (outcome.ok) {
            return ctx.json({ address: outcome.address, kind: outcome.kind, verified: true })
          }
          if (outcome.reason === 'unavailable') {
            throw refuse('CONFLICT', 'ADDRESS_UNAVAILABLE', 'The address is not available')
          }
          throw refuse('BAD_REQUEST', 'ADDRESS_PROOF_INVALID', 'The proof is not valid')
        },
      ),
    },
  } satisfies BetterAuthPlugin
}
