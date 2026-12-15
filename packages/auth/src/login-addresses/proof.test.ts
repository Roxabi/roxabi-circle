/**
 * Request and proof of a login address on the real Kit mount (ADR-0031 D4): pending and verified
 * states, the primary proof, expiry, supersession, mismatch and competing claims.
 */
import { createSqliteD1 } from '@kit/db/testing'
import { describe, expect, it } from 'vitest'
import { createBetterAuth } from '../better-auth-factory'
import { findLoginAddressHolder } from '../repos/login-addresses'
import {
  confirmPage,
  identitySnapshot,
  loginAddressMount,
  origin,
  proofToken,
} from '../test/login-address-mount'
import {
  insertSecondary,
  loginAddressRows,
  storeWithLoginAddresses,
} from '../test/login-address-stores'
import type { LoginAddressesOption } from './composition'

const invalid = { code: 'ADDRESS_PROOF_INVALID' }

describe('login address proof on the Kit mount', () => {
  it('records a pending secondary, then a verified one, and nothing else', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    const before = identitySnapshot(sqlite)

    const requested = await mount.requestAddress(ada.cookie, '  Ada.Work@Example.TEST ')
    expect(requested).toMatchObject({
      status: 200,
      body: { pending: { address: 'ada.work@example.test', kind: 'secondary' } },
    })
    const [mail] = mount.sent
    expect(mount.sent).toHaveLength(1)
    expect(mail).toMatchObject({ to: 'ada.work@example.test', purpose: 'address-proof' })
    expect(mail?.text).toContain(`${origin}${confirmPage}?token=`)
    // Pending reserves, holds and verifies nothing.
    expect(await findLoginAddressHolder(mount.db, 'ada.work@example.test')).toBeNull()
    expect((await mount.list(ada.cookie)).body).toMatchObject({
      primary: { address: 'ada@example.test', verified: true },
      secondaries: [],
      pending: { address: 'ada.work@example.test', kind: 'secondary' },
    })
    expect(identitySnapshot(sqlite)).toEqual(before)

    const proved = await mount.prove(ada.cookie, proofToken(mail))
    expect(proved).toMatchObject({
      status: 200,
      body: { address: 'ada.work@example.test', kind: 'secondary', verified: true },
      cookies: [],
    })
    expect((await mount.list(ada.cookie)).body).toEqual({
      primary: { address: 'ada@example.test', verified: true },
      secondaries: [{ address: 'ada.work@example.test' }],
      pending: null,
    })
    // No session, sign-in, membership or credential change.
    expect(identitySnapshot(sqlite)).toEqual(before)
    expect(await mount.prove(ada.cookie, proofToken(mail))).toMatchObject({
      status: 400,
      body: invalid,
    })
  })

  it('proves an unverified primary and keeps password, Google link and every session', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test', false)
    sqlite
      .prepare(
        "INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES ('acct-google', 'google-sub-1', 'google', ?, 0, 0)",
      )
      .run(ada.id)
    const second = await mount.signIn('ada@example.test')
    const before = identitySnapshot(sqlite)

    const elsewhere = await mount.requestAddress(ada.cookie, 'ada.work@example.test')
    expect(elsewhere).toMatchObject({ status: 403, body: { code: 'PRIMARY_NOT_VERIFIED' } })
    expect(mount.sent).toEqual([])

    const requested = await mount.requestAddress(ada.cookie, 'ADA@example.test')
    expect(requested.body).toMatchObject({
      pending: { address: 'ada@example.test', kind: 'primary' },
    })
    expect(await mount.prove(ada.cookie, proofToken(mount.sent[0]))).toMatchObject({
      status: 200,
      body: { address: 'ada@example.test', kind: 'primary', verified: true },
    })
    expect((await mount.list(second)).body).toMatchObject({
      primary: { address: 'ada@example.test', verified: true },
      pending: null,
    })
    expect(identitySnapshot(sqlite)).toEqual(before)
    for (const cookie of [ada.cookie, second]) {
      const session = await mount.call('GET', '/get-session', { cookie })
      expect(session.body).toMatchObject({ user: { id: ada.id, emailVerified: true } })
    }
    // A verified primary opens the secondary request.
    expect((await mount.requestAddress(second, 'ada.work@example.test')).status).toBe(200)
  })

  it('sends a proof only to the syntax of mail and of the installed sign-in routes', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    for (const email of [
      '',
      `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.test`,
      'ada',
      'a@b@example.test',
      'ada work@example.test',
      'adä@example.test',
      'ada..work@example.test',
      '.ada@example.test',
      'ada@example..test',
      'ada@.example.test',
      'ada@example',
      'ada@-example.test',
      'ada[work@example.test',
      'ada(work)@example.test',
      '"ada"@example.test',
      'ada@[192.0.2.1]',
      `${'a'.repeat(65)}@example.test`,
      // Dot-atom mail syntax that Better Auth's sign-in, magic-link and reset routes refuse.
      'ada/work@example.test',
      'ada=work@example.test',
    ]) {
      const reply = await mount.requestAddress(ada.cookie, email)
      expect(reply, email).toMatchObject({ status: 400, body: { code: 'ADDRESS_INVALID' } })
    }
    // Refused before any mail, request or address.
    expect(mount.sent).toEqual([])
    expect(sqlite.prepare('SELECT count(*) FROM login_address_request').pluck().get()).toBe(0)
    expect(loginAddressRows(sqlite).map((row) => row.address)).toEqual(['ada@example.test'])
    // An apostrophe and a tag are in both, and the address is stored lower-cased.
    expect(
      await mount.requestAddress(ada.cookie, " O'Hara+Tag@Mail-1.Example.TEST "),
    ).toMatchObject({
      status: 200,
      body: { pending: { address: "o'hara+tag@mail-1.example.test" } },
    })
  })

  it('refuses already held addresses and off-origin links before any send', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    insertSecondary(sqlite, ada.id, 'ada.old@example.test')
    for (const email of ['Ada@example.test', 'ada.old@example.test']) {
      const reply = await mount.requestAddress(ada.cookie, email)
      expect(reply, email).toMatchObject({ status: 409, body: { code: 'ADDRESS_ALREADY_HELD' } })
    }
    const offsite = await mount.requestAddress(
      ada.cookie,
      'ada.work@example.test',
      'https://elsewhere.test/confirm',
    )
    expect(offsite.status).toBe(403)
    expect(mount.sent).toEqual([])
    expect((await mount.list(ada.cookie)).body).toMatchObject({ pending: null })
  })

  it('a primary verified by another flow first leaves the primary proof without effect', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test', false)
    await mount.requestAddress(ada.cookie, 'ada@example.test')
    // As a magic-link sign-in would: the primary is verified before the proof is used.
    sqlite.prepare('UPDATE "user" SET email_verified = 1, updated_at = 7 WHERE id = ?').run(ada.id)
    expect((await mount.list(ada.cookie)).body).toMatchObject({
      primary: { verified: true },
      pending: null,
    })
    expect(await mount.prove(ada.cookie, proofToken(mount.sent[0]))).toMatchObject({
      status: 400,
      body: invalid,
    })
    expect(sqlite.prepare('SELECT updated_at FROM "user" WHERE id = ?').get(ada.id)).toEqual({
      updated_at: 7,
    })
    expect(sqlite.prepare('SELECT count(*) AS n FROM login_address_request').get()).toEqual({
      n: 1,
    })
  })

  it('an expired, superseded or foreign proof writes nothing and keeps the current request', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    const bob = await mount.holder('bob@example.test')

    await mount.requestAddress(ada.cookie, 'ada.one@example.test')
    await mount.requestAddress(ada.cookie, 'ada.two@example.test')
    const [superseded, current] = mount.sent.map(proofToken)
    expect(await mount.prove(ada.cookie, superseded!)).toMatchObject({ status: 400, body: invalid })
    expect(await mount.prove(bob.cookie, current!)).toMatchObject({ status: 400, body: invalid })
    expect(await mount.prove(ada.cookie, 'x'.repeat(32))).toMatchObject({
      status: 400,
      body: invalid,
    })
    expect((await mount.list(ada.cookie)).body).toMatchObject({
      secondaries: [],
      pending: { address: 'ada.two@example.test' },
    })
    expect((await mount.list(bob.cookie)).body).toMatchObject({ secondaries: [], pending: null })
    expect(await mount.prove(ada.cookie, current!)).toMatchObject({ status: 200 })

    await mount.requestAddress(ada.cookie, 'ada.three@example.test')
    sqlite.prepare('UPDATE login_address_request SET expires_at = ?').run(Date.now() - 1)
    expect((await mount.list(ada.cookie)).body).toMatchObject({ pending: null })
    expect(await mount.prove(ada.cookie, proofToken(mount.sent.at(-1)))).toMatchObject({
      status: 400,
      body: invalid,
    })
    expect(loginAddressRows(sqlite).map((row) => row.address)).toEqual([
      'ada.two@example.test',
      'ada@example.test',
      'bob@example.test',
    ])
  })

  it('competing proofs of one address leave one owner, with no transfer or merge', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    const bob = await mount.holder('bob@example.test')
    await mount.requestAddress(ada.cookie, 'shared@example.test')
    await mount.requestAddress(bob.cookie, 'shared@example.test')
    const [adaToken, bobToken] = mount.sent.map(proofToken)
    const before = identitySnapshot(sqlite)

    const replies = await Promise.all([
      mount.prove(ada.cookie, adaToken!),
      mount.prove(bob.cookie, bobToken!),
    ])
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409])
    const loser = replies.find((reply) => reply.status === 409)
    expect(loser?.body).toEqual(expect.objectContaining({ code: 'ADDRESS_UNAVAILABLE' }))
    const owner = await findLoginAddressHolder(mount.db, 'shared@example.test')
    expect([ada.id, bob.id]).toContain(owner?.userId)
    expect(identitySnapshot(sqlite)).toEqual(before)
    // The losing request stays pending; a retry still cannot take the address.
    const [retryCookie, retryToken] =
      owner?.userId === ada.id ? [bob.cookie, bobToken] : [ada.cookie, adaToken]
    expect(await mount.prove(retryCookie, retryToken!)).toMatchObject({
      status: 409,
      body: { code: 'ADDRESS_UNAVAILABLE' },
    })
    // List never reflects another User's hold before proof (D4 item 1): still pending.
    expect((await mount.list(retryCookie)).body).toMatchObject({
      pending: { address: 'shared@example.test' },
    })
  })

  it('a sign-up that takes the address first wins over the pending proof', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    await mount.requestAddress(ada.cookie, 'taken@example.test')
    await mount.holder('Taken@example.test', false)
    expect(await mount.prove(ada.cookie, proofToken(mount.sent[0]))).toMatchObject({
      status: 409,
      body: { code: 'ADDRESS_UNAVAILABLE' },
    })
    expect(await findLoginAddressHolder(mount.db, 'taken@example.test')).toMatchObject({
      kind: 'primary',
      verified: false,
    })
  })

  it('a link opened with GET consumes nothing', async () => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    await mount.requestAddress(ada.cookie, 'ada.work@example.test')
    const token = proofToken(mount.sent[0])
    const opened = await mount.call('GET', `/login-addresses/prove?token=${token}`, {
      cookie: ada.cookie,
    })
    expect(opened.status).toBeGreaterThanOrEqual(400)
    expect(await mount.prove(ada.cookie, token)).toMatchObject({ status: 200 })
  })
})

describe('without the opt-in', () => {
  it.each([
    ['no loginAddresses option', {}],
    ['enabled false', { loginAddresses: { enabled: false } as unknown as LoginAddressesOption }],
    ['enabled "true"', { loginAddresses: { enabled: 'true' } as unknown as LoginAddressesOption }],
  ])('createBetterAuth mounts no address operation (%s)', async (_, option) => {
    const sqlite = storeWithLoginAddresses()
    const mount = loginAddressMount(sqlite)
    const ada = await mount.holder('ada@example.test')
    const plain = createBetterAuth({
      database: createSqliteD1(sqlite),
      secret: 'x'.repeat(40),
      baseURL: origin,
      trustedOrigins: [origin],
      useSecureCookies: false,
      ...option,
    })
    for (const [method, path] of [
      ['GET', '/login-addresses'],
      ['POST', '/login-addresses/request'],
      ['POST', '/login-addresses/prove'],
      ['POST', '/login-addresses/promote'],
    ] as const) {
      const response = await plain.handler(
        new Request(`${origin}/api/auth${path}`, {
          method,
          headers: { origin, cookie: ada.cookie, 'content-type': 'application/json' },
          ...(method === 'POST' ? { body: '{}' } : {}),
        }),
      )
      expect(response.status, path).toBe(404)
    }
  })
})
