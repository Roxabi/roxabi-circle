/**
 * First-time Google linking under the login address opt-in (ADR-0031 D7). Linking still matches
 * the primary only: Better Auth's own lookup by the stored primary runs first, unchanged. An
 * unlinked Google identity whose verified email that lookup misses, but that a User holds in the
 * login address set (a secondary, or a primary stored in another spelling), is refused with
 * `account_not_linked`: no Account is linked, no User is created and `google.admit` never runs for
 * a held address. A linked Account is found by its subject and never reaches this lookup. An
 * unreadable set refuses the callback rather than treating the address as unknown (D10).
 */
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import type { AddressHolder } from '../policy/session-generation'

export function googleLoginAddressPlugin(addressHolder: AddressHolder) {
  // Better Auth merges a context a before hook returns into this endpoint call only.
  const refuseHeldAddresses = createAuthMiddleware(async (ctx) => {
    const adapter = ctx.context.internalAdapter
    const findUserByEmail: typeof adapter.findUserByEmail = async (email, options) => {
      const found = await adapter.findUserByEmail(email, options)
      if (found || (await addressHolder(email)) === null) return found
      throw new APIError('FORBIDDEN', { code: 'account_not_linked', message: 'account_not_linked' })
    }
    return { context: { context: { internalAdapter: { ...adapter, findUserByEmail } } } }
  })

  return {
    id: 'kit-google-login-addresses',
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === '/callback/:id' && ctx.params?.id === 'google',
          handler: refuseHeldAddresses,
        },
      ],
    },
  } satisfies BetterAuthPlugin
}
