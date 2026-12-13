/**
 * Pending requests and proof completion over the `login_addresses` set (ADR-0031 D3 rule 3, D4).
 * Internal Kit writers: no App reaches them before the opt-in ships.
 */
import { and, asc, eq, gt, sql } from 'drizzle-orm'
import { baUser } from '../better-auth-schema'
import type { KitRepoDb } from '../repos/db-type'
import { hashVerificationIdentifier } from '../verification-identifier'
import { loginAddress, loginAddressKey, loginAddressRequest } from './schema'

type LoginAddressRequestKind = 'primary' | 'secondary'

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

/**
 * The holder's addresses and the request that can still complete, read in one batch so a proof
 * committing meanwhile shows either as pending or as verified (D6 `list`). `null`: no primary row.
 */
export async function readLoginAddressState(db: KitRepoDb, userId: string, now: number) {
  const [held, requests] = await db.batch([
    db
      .select({
        address: loginAddress.address,
        kind: loginAddress.kind,
        primaryVerified: baUser.emailVerified,
      })
      .from(loginAddress)
      .innerJoin(baUser, eq(baUser.id, loginAddress.userId))
      .where(eq(loginAddress.userId, userId))
      .orderBy(asc(loginAddress.createdAt), asc(loginAddress.address)),
    db
      .select({
        address: loginAddressRequest.address,
        kind: loginAddressRequest.kind,
        expiresAt: loginAddressRequest.expiresAt,
      })
      .from(loginAddressRequest)
      .where(and(eq(loginAddressRequest.userId, userId), gt(loginAddressRequest.expiresAt, now)))
      .limit(1),
  ])
  const primary = held.find((row) => row.kind === 'primary')
  if (!primary) return null
  const [request] = requests
  // A primary request completes only while its address is the unverified primary (D4 item 7).
  const live =
    request?.kind === 'secondary' ||
    (request?.address === primary.address && !primary.primaryVerified)
  return {
    primary: { address: primary.address, verified: primary.primaryVerified },
    secondaries: held.filter((row) => row.kind === 'secondary').map(({ address }) => ({ address })),
    pending: live && request ? request : null,
  }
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
 * Completes the request whose proof digest is `proof`, for `userId` only (D4 items 4 and 7). One
 * batch runs the ownership write, then consumes the request only when that write changed a row:
 * `changes()` counts the previous statement of the batch. A secondary is recorded only while
 * nobody holds the address and the primary is verified; a primary proof verifies only the User's
 * current, unverified primary. Otherwise nothing is written, so a stale, foreign or losing proof
 * never withdraws the current request.
 */
export async function completeLoginAddressProof(
  db: KitRepoDb,
  { userId, proof, now }: { userId: string; proof: string; now: number },
): Promise<LoginAddressProofOutcome> {
  const live = sql`login_address_request as r
    where r.proof = ${proof} and r.user_id = ${userId} and r.expires_at > ${now}`
  const consume = db
    .delete(loginAddressRequest)
    .where(
      and(
        eq(loginAddressRequest.proof, proof),
        eq(loginAddressRequest.userId, userId),
        sql`changes() = 1`,
      ),
    )
  const [request] = await db
    .select({ kind: loginAddressRequest.kind })
    .from(loginAddressRequest)
    .where(
      and(
        eq(loginAddressRequest.proof, proof),
        eq(loginAddressRequest.userId, userId),
        gt(loginAddressRequest.expiresAt, now),
      ),
    )
    .limit(1)
  // The kind picks the write; both writes recheck the request, so a replacement in between
  // leaves nothing written.
  if (request?.kind === 'primary') {
    const [verified] = await db.batch([
      db
        .update(baUser)
        .set({ emailVerified: true, updatedAt: new Date(now) })
        .where(
          and(
            eq(baUser.id, userId),
            eq(baUser.emailVerified, false),
            sql`exists (
              select 1 from ${live} and r.kind = 'primary' and exists (
                select 1 from login_address as held
                where held.address = r.address and held.user_id = r.user_id
                  and held.kind = 'primary'))`,
          ),
        )
        .returning({ email: baUser.email }),
      consume,
    ])
    const address = verified[0] && loginAddressKey(verified[0].email)
    return address ? { ok: true, address, kind: 'primary' } : { ok: false, reason: 'invalid' }
  }
  const [added] = await db.batch([
    db
      .insert(loginAddress)
      .select(sql`
        select r.address, r.user_id, 'secondary', ${now} from ${live} and r.kind = 'secondary'
          and not exists (select 1 from login_address as held where held.address = r.address)
          and exists (select 1 from "user" as u where u.id = r.user_id and u.email_verified = 1)`)
      .returning({ address: loginAddress.address }),
    consume,
  ])
  const [row] = added
  if (row) return { ok: true, address: row.address, kind: 'secondary' }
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
