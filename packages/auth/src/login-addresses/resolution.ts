/**
 * Sign-in and recovery through verified login addresses (ADR-0031 D7, D8, D10), composed only
 * through `KitComposition.loginAddressResolution`.
 *
 * The lookups of password sign-in and sign-up, magic-link verification and password reset read
 * the primary first, exactly as before. Only an address no primary matches is read from
 * `login_address`, and only a `secondary` row resolves. A pending request is never held there, so
 * it neither resolves nor hides a holder. An unreadable store refuses the request: the address is
 * never treated as unknown, so no User is created for it.
 */
import { tryGetCurrentAuthEndpointContext } from '@better-auth/core/context'
import type { BetterAuthPlugin } from 'better-auth'
import { createAuthMiddleware } from 'better-auth/api'
import type { ResetPurpose } from '../auth-email'
import { emailBudgetKey } from '../policy/email-budget'
import type { SecondaryHolder } from '../policy/session-generation'
import { BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS } from '../repos/ba-throttle'
import type { KitRepoDb } from '../repos/db-type'
import { findLoginAddressHolder } from '../repos/login-addresses'
import { assertRateLimit } from '../repos/rate-limit'

/** Better Auth endpoints whose account lookup reaches the holder of a verified secondary. */
const RESOLVED_PATHS: Readonly<Record<string, true>> = {
  '/sign-in/email': true,
  '/sign-up/email': true,
  '/magic-link/verify': true,
  '/request-password-reset': true,
}

export function createLoginAddressResolution(db: KitRepoDb) {
  const secondaryHolder: SecondaryHolder = async (address) => {
    const holder = await findLoginAddressHolder(db, address)
    return holder?.kind === 'secondary' ? holder.userId : null
  }

  // Better Auth merges a context a before hook returns into this endpoint call only.
  const resolveLookups = createAuthMiddleware(async (ctx) => {
    const adapter = ctx.context.internalAdapter
    const findUserByEmail: typeof adapter.findUserByEmail = async (email, options) => {
      const found = await adapter.findUserByEmail(email, options)
      if (found) return found
      const userId = await secondaryHolder(email)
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
   * A reset to a verified primary is `recovery`; a reset to an unverified primary stays ordinary.
   * Requested through another address of the User, it also spends the primary's e-mail budget, so
   * requests through every address share one budget toward it. A full budget throws before the
   * send: Better Auth logs the failed send and answers as for any reset request.
   */
  const resetPurpose: ResetPurpose = async (user) => {
    if (!user.emailVerified) return
    const requested: unknown = tryGetCurrentAuthEndpointContext()?.body?.email
    if (typeof requested !== 'string' || requested.toLowerCase() !== user.email.toLowerCase()) {
      const key = await emailBudgetKey(user.email)
      await assertRateLimit(db, key, BA_THROTTLE_LIMIT, BA_THROTTLE_WINDOW_MS)
    }
    return 'recovery'
  }

  return { plugin, secondaryHolder, resetPurpose }
}
