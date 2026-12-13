import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { baInvitation, baMember, baUser } from '@kit/auth/schema'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDemoDatabase } from '../seed/seed-db'
import { createApiTestContext, sessionHeaders, TEST_ORIGIN } from './api-fixture'
import { businessSessionCookie } from './business-session.test-support'
import { hashFixtureCredential } from './fixture-credential'

const ENV = {
  ALLOW_PUBLIC_SIGNUP: 'false',
  ENVIRONMENT: 'test',
  CORS_ORIGINS: TEST_ORIGIN,
  EMAIL_TRANSPORT: 'log',
}

/** Kept as written at adoption; the set reserves `legacy.member@kit.local` for it. */
const LEGACY_PRIMARY = ' Legacy.Member@Kit.Local'
/** Also kept as written, never verified: reserved, but it proves no control. */
const UNVERIFIED_PRIMARY = 'Unverified.Member@Kit.Local'

type Context = ReturnType<typeof createApiTestContext>

/** The Example journal before the set, a demo seed and one legacy primary, then the set's file. */
async function adoptedExample(): Promise<Context> {
  const context = createApiTestContext({ ...ENV, through: '0035_otel.sql' })
  await seedDemoDatabase(context.db, { notes: false, environment: 'test' }, hashFixtureCredential)
  const insertUser = context.env.DB.prepare(
    'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)',
  )
  await insertUser.bind('user_legacy', 'Legacy', LEGACY_PRIMARY, 1).run()
  await insertUser.bind('user_unverified', 'Unverified', UNVERIFIED_PRIMARY, 0).run()
  const migration = join(import.meta.dirname, '../../migrations/0036_login_addresses.sql')
  await context.env.DB.exec(readFileSync(migration, 'utf8'))
  return context
}

async function userIds(context: Context) {
  const rows = await context.db.select({ id: baUser.id }).from(baUser).orderBy(baUser.id)
  return rows.map((row) => row.id)
}

function post(context: Context, path: string, cookie: string, body: unknown) {
  return context.app.request(
    path,
    {
      method: 'POST',
      headers: sessionHeaders(cookie, undefined, TEST_ORIGIN),
      body: JSON.stringify(body),
    },
    context.env,
  )
}

describe('Example App after adopting login_addresses', () => {
  it('answers provisioning of a legacy primary in another spelling like any existing User', async () => {
    const context = await adoptedExample()
    const before = await userIds(context)
    const superCookie = await businessSessionCookie(context.env, 'super@kit.local')
    const staffCookie = await businessSessionCookie(context.env, 'staff@kit.local')

    const asSuper = await post(context, '/api/admin/users', superCookie, {
      email: 'legacy.member@kit.local',
    })
    expect(asSuper.status).toBe(409)
    // No shared Organization: the same 404 as any out-of-scope existing User, never an oracle.
    const asStaff = await post(context, '/api/admin/users', staffCookie, {
      email: 'LEGACY.MEMBER@kit.local',
      memberships: [{ orgId: 'org_acme', role: 'member' }],
    })
    expect(asStaff.status).toBe(404)
    expect(await userIds(context)).toEqual(before)
  })

  it('invites the legacy holder instead of creating a second User, granting nothing by itself', async () => {
    const context = await adoptedExample()
    const before = await userIds(context)
    const ownerCookie = await businessSessionCookie(context.env, 'team-owner@kit.local')

    const create = await post(context, '/api/orgs/org_team/invitations', ownerCookie, {
      email: 'legacy.member@KIT.local',
      role: 'member',
    })
    expect(create.status).toBe(201)
    const { invitation } = (await create.json()) as { invitation: { id: string; email: string } }
    expect(invitation.email).toBe('legacy.member@kit.local')
    expect(await userIds(context)).toEqual(before)
    const memberships = () =>
      context.db.select().from(baMember).where(eq(baMember.userId, 'user_legacy'))
    expect(await memberships()).toEqual([])

    const accept = (cookie: string) =>
      post(context, `/api/invitations/${invitation.id}/accept`, cookie, {})
    const otherUser = await businessSessionCookie(context.env, 'solo@kit.local')
    expect((await accept(otherUser)).status).toBe(403)
    const holder = await businessSessionCookie(context.env, LEGACY_PRIMARY)
    expect((await accept(holder)).status).toBe(200)
    expect(await memberships()).toMatchObject([{ organizationId: 'org_team', role: 'member' }])
  })

  it('refuses to invite an unverified legacy primary under another spelling, creating nothing', async () => {
    const context = await adoptedExample()
    const before = await userIds(context)
    const ownerCookie = await businessSessionCookie(context.env, 'team-owner@kit.local')

    const create = await post(context, '/api/orgs/org_team/invitations', ownerCookie, {
      email: 'unverified.member@kit.local',
      role: 'member',
    })
    expect(create.status).toBe(409)
    expect(await userIds(context)).toEqual(before)
    const invitations = await context.db
      .select()
      .from(baInvitation)
      .where(eq(baInvitation.email, 'unverified.member@kit.local'))
    expect(invitations).toEqual([])
  })
})
