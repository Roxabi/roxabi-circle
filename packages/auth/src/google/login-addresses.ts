/**
 * Google under the login address opt-in (ADR-0031 D7).
 *
 * First-time linking still matches the primary only: Better Auth's own lookup by the stored primary
 * runs first, unchanged. An unlinked Google identity whose verified email that lookup misses, but
 * that a User holds in the login address set (a secondary, or a primary stored in another
 * spelling), is refused with `account_not_linked`: no Account is linked, no User is created and
 * `google.admit` never runs for a held address. A linked Account is found by its subject and never
 * reaches this lookup. An unreadable set refuses the callback rather than treating the address as
 * unknown (D10).
 */
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { and, eq, exists, sql } from 'drizzle-orm'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { baUser } from '../better-auth-schema'
import { loginAddress, loginAddressKey } from '../login-addresses/schema'
import type { AddressHolder } from '../policy/session-generation'
import type { KitRepoDb } from '../repos/db-type'

/**
 * Whether the verified Google `email` of an Account linked to `userId` still reaches that User once
 * it missed the stored primary. One statement reads the stored primary and the User's secondaries,
 * so a promotion since that miss moves the address between them, never out of the answer. The
 * primary matches as without the opt-in, by its stored spelling ignoring case: normalization adds
 * no match. A secondary of that User matches in its stored form; another User's address never does.
 * An unreadable set throws, naming no address.
 */
export async function linkedGoogleEmailMatches(
  db: KitRepoDb,
  userId: string,
  email: string,
): Promise<boolean> {
  const key = loginAddressKey(email)
  const secondary = db
    .select({ address: loginAddress.address })
    .from(loginAddress)
    .where(
      key === null
        ? sql`0`
        : and(
            eq(loginAddress.userId, baUser.id),
            eq(loginAddress.address, key),
            eq(loginAddress.kind, 'secondary'),
          ),
    )
  try {
    const [row] = await db
      .select({ primary: baUser.email, secondary: exists(secondary) })
      .from(baUser)
      .where(eq(baUser.id, userId))
      .limit(1)
    if (!row) return false
    return row.primary.toLowerCase() === email.toLowerCase() || Boolean(row.secondary)
  } catch (error) {
    // Drizzle's query error quotes the bound address; its driver cause does not.
    throw new Error('login address store unavailable', {
      cause: error instanceof DrizzleQueryError ? error.cause : error,
    })
  }
}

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
