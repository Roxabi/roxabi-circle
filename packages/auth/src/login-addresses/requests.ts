/**
 * Pending requests and proof completion over the `login_addresses` set (ADR-0031 D3 rule 3, D4).
 * Internal Kit writers: no App reaches them before the opt-in ships.
 */
import { and, eq, gt, sql } from 'drizzle-orm'
import { baUser } from '../better-auth-schema'
import type { KitRepoDb } from '../repos/db-type'
import { hashVerificationIdentifier } from '../verification-identifier'
import { loginAddress, loginAddressKey, loginAddressRequest } from './schema'

export type LoginAddressRequestKind = 'primary' | 'secondary'

export type PendingLoginAddress = {
  address: string
  kind: LoginAddressRequestKind
  /** Epoch milliseconds. */
  expiresAt: number
}

export type LoginAddressProofOutcome =
  | { ok: true; address: string; kind: LoginAddressRequestKind }
  | { ok: false; reason: 'invalid' | 'unavailable' }

/** Verification identifier digest of a proof token (ADR-0002 D8); the token is never stored. */
export function loginAddressProofDigest(token: string): Promise<string> {
  return hashVerificationIdentifier(`login-address-proof:${token}`)
}

/** Records the holder's request, replacing any earlier one of the same User (D3 rule 3). */
export async function recordLoginAddressRequest(
  db: KitRepoDb,
  request: PendingLoginAddress & { userId: string; proof: string },
): Promise<void> {
  const { userId, address, kind, proof, expiresAt } = request
  const createdAt = Date.now()
  await db
    .insert(loginAddressRequest)
    .values({ userId, address, kind, proof, expiresAt, createdAt })
    .onConflictDoUpdate({
      target: loginAddressRequest.userId,
      set: { address, kind, proof, expiresAt, createdAt },
    })
}

/** Withdraws exactly this request after a failed send; a newer request of the same User stays. */
export async function withdrawLoginAddressRequest(
  db: KitRepoDb,
  userId: string,
  proof: string,
): Promise<void> {
  await db
    .delete(loginAddressRequest)
    .where(and(eq(loginAddressRequest.userId, userId), eq(loginAddressRequest.proof, proof)))
}

/** The holder's unexpired request, or `null`. It holds nothing. */
export async function readPendingLoginAddress(
  db: KitRepoDb,
  userId: string,
  now: number,
): Promise<PendingLoginAddress | null> {
  const [row] = await db
    .select({
      address: loginAddressRequest.address,
      kind: loginAddressRequest.kind,
      expiresAt: loginAddressRequest.expiresAt,
    })
    .from(loginAddressRequest)
    .where(and(eq(loginAddressRequest.userId, userId), gt(loginAddressRequest.expiresAt, now)))
    .limit(1)
  return row ?? null
}

/** Whether the session acts for someone else: Impersonation or Organization representation. */
export async function isDelegatedSession(db: KitRepoDb, sessionId: string): Promise<boolean> {
  const rows = await db.all(sql`
    select 1 from impersonation_sessions where session_id = ${sessionId}
    union all
    select 1 from organization_representation_sessions where session_id = ${sessionId}
    limit 1`)
  return rows.length > 0
}

/**
 * Completes the request whose proof digest is `proof`, for `userId` only, in one batch (D4 items 4
 * and 7). A secondary is recorded only while nobody holds the address and the primary is verified;
 * a primary proof sets `emailVerified` only while the request's address is still the User's
 * primary. The request is consumed only with that write. Otherwise nothing is written, so a stale,
 * foreign or losing proof never withdraws the current request.
 */
export async function completeLoginAddressProof(
  db: KitRepoDb,
  { userId, proof, now }: { userId: string; proof: string; now: number },
): Promise<LoginAddressProofOutcome> {
  const request = sql`login_address_request as r
    where r.proof = ${proof} and r.user_id = ${userId} and r.expires_at > ${now}`
  const secondary = db
    .insert(loginAddress)
    .select(sql`
      select r.address, r.user_id, 'secondary', ${now} from ${request} and r.kind = 'secondary'
        and not exists (select 1 from login_address as held where held.address = r.address)
        and exists (select 1 from "user" as u where u.id = r.user_id and u.email_verified = 1)`)
    .returning({ address: loginAddress.address })
  const primary = db
    .update(baUser)
    .set({ emailVerified: true, updatedAt: new Date(now) })
    .where(
      and(
        eq(baUser.id, userId),
        sql`exists (
          select 1 from ${request} and r.kind = 'primary' and exists (
            select 1 from login_address as held
            where held.address = r.address and held.user_id = r.user_id and held.kind = 'primary'))`,
      ),
    )
    .returning({ email: baUser.email })
  // After either write, the User holds the requested address in the requested kind, verified.
  const consume = db.delete(loginAddressRequest).where(
    and(
      eq(loginAddressRequest.proof, proof),
      eq(loginAddressRequest.userId, userId),
      gt(loginAddressRequest.expiresAt, now),
      sql`exists (
        select 1 from login_address as held join "user" as u on u.id = held.user_id
        where held.address = ${loginAddressRequest.address}
          and held.user_id = ${loginAddressRequest.userId}
          and held.kind = ${loginAddressRequest.kind}
          and (held.kind = 'secondary' or u.email_verified = 1))`,
    ),
  )
  const [added, verified] = await db.batch([secondary, primary, consume])
  const [secondaryRow] = added
  if (secondaryRow) return { ok: true, address: secondaryRow.address, kind: 'secondary' }
  const primaryAddress = verified[0] && loginAddressKey(verified[0].email)
  if (primaryAddress) return { ok: true, address: primaryAddress, kind: 'primary' }
  return { ok: false, reason: await refusal(db, userId, proof, now) }
}

/**
 * Why nothing was written. `unavailable` only for the requester's own live secondary request whose
 * address another User holds; every other case is one undistinguished `invalid` (D4 item 3).
 */
async function refusal(
  db: KitRepoDb,
  userId: string,
  proof: string,
  now: number,
): Promise<'invalid' | 'unavailable'> {
  const [request] = await db
    .select({
      address: loginAddressRequest.address,
      kind: loginAddressRequest.kind,
      expiresAt: loginAddressRequest.expiresAt,
    })
    .from(loginAddressRequest)
    .where(and(eq(loginAddressRequest.proof, proof), eq(loginAddressRequest.userId, userId)))
    .limit(1)
  if (request?.kind !== 'secondary' || request.expiresAt <= now) return 'invalid'
  const [holder] = await db
    .select({ userId: loginAddress.userId })
    .from(loginAddress)
    .where(eq(loginAddress.address, request.address))
    .limit(1)
  if (!holder || holder.userId === userId) return 'invalid'
  return 'unavailable'
}
