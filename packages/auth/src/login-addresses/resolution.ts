/**
 * Sign-in and recovery through verified login addresses (ADR-0031 D7, D8, D10), composed only by
 * the `loginAddresses` opt-in with the rest of the lifecycle.
 *
 * The lookups of password sign-in and sign-up, magic-link verification and password reset read
 * the stored primary first, exactly as before. Only an address that lookup misses is read from
 * `login_address`, which resolves it to its holder: a verified secondary, or a primary stored in
 * another spelling or promoted between the two reads. A pending request is never held there, so it
 * neither resolves nor hides a holder. An unreadable store refuses the request: the address is
 * never treated as unknown, so no User is created for it.
 */
import { tryGetCurrentAuthEndpointContext } from '@better-auth/core/context'
import type { BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware } from 'better-auth/api'
import type { ResetHandoff } from '../auth-email'
import { normalizeEmail } from '../org-roles'
import { emailBudgetKey } from '../policy/email-budget'
import type { AddressHolder } from '../policy/session-generation'
import { BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS } from '../repos/ba-throttle'
import type { KitRepoDb } from '../repos/db-type'
import { findLoginAddressHolder } from '../repos/login-addresses'
import { assertRateLimit } from '../repos/rate-limit'
import { releaseRecovery, reserveRecovery } from './recovery'

/** Better Auth endpoints whose account lookup reaches the holder of a login address. */
const RESOLVED_PATHS: Readonly<Record<string, true>> = {
  '/sign-in/email': true,
  '/sign-up/email': true,
  '/magic-link/verify': true,
  '/request-password-reset': true,
}

export function createLoginAddressResolution(db: KitRepoDb) {
  const addressHolder: AddressHolder = async (address) =>
    (await findLoginAddressHolder(db, address))?.userId ?? null

  // Better Auth merges a context a before hook returns into this endpoint call only.
  const resolveLookups = createAuthMiddleware(async (ctx) => {
    const adapter = ctx.context.internalAdapter
    const findUserByEmail: typeof adapter.findUserByEmail = async (email, options) => {
      const found = await adapter.findUserByEmail(email, options)
      if (found) return found
      const userId = await addressHolder(email)
      const user = userId === null ? null : await adapter.findUserById(userId)
      if (!user) return null
      return {
        user,
        accounts: options?.includeAccounts ? await adapter.findAccounts(user.id) : [],
      }
    }
    return { context: { context: { internalAdapter: { ...adapter, findUserByEmail } } } }
  })

  const plugin = {
    id: 'kit-login-address-resolution',
    hooks: {
      before: [
        { matcher: (ctx) => RESOLVED_PATHS[ctx.path ?? ''] === true, handler: resolveLookups },
      ],
    },
  } satisfies BetterAuthPlugin

  /**
   * Runs at the handoff to the port. Requested through another address, the reset first spends the
   * recipient's e-mail budget, so requests through every address share one budget toward the
   * primary. It then reserves the User, which succeeds only while `to` is still its primary and the
   * reset token Better Auth stored is unexpired: after a primary change committed since Better Auth
   * looked the User up, nothing is sent, never redirected. The reservation lasts until the port
   * returns (`recovery.ts`). A verified primary makes the send `recovery`; an unverified one stays
   * ordinary. A full budget, a failed reservation or a handoff after the token's stored expiry
   * throws: Better Auth logs the failed send and answers as for any reset request.
   */
  const resetHandoff: ResetHandoff = async ({ userId, to, token, tokenLifetime, deliver }) => {
    const recipient = normalizeEmail(to)
    const requested: unknown = tryGetCurrentAuthEndpointContext()?.body?.email
    if (typeof requested !== 'string' || normalizeEmail(requested) !== recipient) {
      const key = await emailBudgetKey(recipient)
      await assertRateLimit(db, key, BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS)
    }
    const reservation = await reserveRecovery(db, { userId, to, token, tokenLifetime })
    if (!reservation)
      throw new Error('reset recipient is no longer the primary or its token expired')
    try {
      // Nothing is awaited between this check and the port: a mail handed over starts before its
      // token's stored expiry, while the reservation still has a token lifetime to run.
      if (Date.now() >= reservation.tokenExpiresAt)
        throw new Error('reset token expired before the handoff')
      await deliver(reservation.purpose)
    } finally {
      // A reservation left behind expires on its own; until then it holds the primary.
      await releaseRecovery(db, reservation.id).catch(() => {
        console.warn(
          JSON.stringify({ level: 'warn', msg: 'login_address_recovery_release_failed', userId }),
        )
      })
    }
  }

  return { plugin, addressHolder, resetHandoff }
}
