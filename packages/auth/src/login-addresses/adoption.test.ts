import type Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  countLoginAddressAdoptionConflicts,
  findLoginAddressAdoptionConflicts,
  findLoginAddressHolder,
  listUserLoginAddresses,
  userLoginAddress,
} from '../repos/login-addresses'
import {
  applyLoginAddresses,
  insertUser,
  loginAddressRows,
  repoDb,
  storeWithoutLoginAddresses,
  tableNames,
} from '../test/login-address-stores'
import { loginAddressKey } from './schema'

const historyQueries = [
  'SELECT * FROM "user" ORDER BY rowid',
  'SELECT * FROM account ORDER BY rowid',
  'SELECT * FROM session ORDER BY rowid',
  'SELECT * FROM verification ORDER BY rowid',
  'SELECT * FROM organization ORDER BY rowid',
  'SELECT * FROM member ORDER BY rowid',
  'SELECT * FROM user_platform_roles ORDER BY rowid',
]

const historyRows = [
  "INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ('acc-ada', 'u-ada', 'credential', 'u-ada', 'hash', 0, 0)",
  "INSERT INTO account (id, account_id, provider_id, issuer, user_id, created_at, updated_at) VALUES ('acc-cy', 'google-subject-cy', 'google', 'https://accounts.google.com', 'u-cy', 0, 0)",
  "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-a', 'Org A', 'org-a', 0)",
  "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('m-ada', 'org-a', 'u-ada', 'owner', 0), ('m-bob', 'org-a', 'u-bob', 'member', 0)",
  "INSERT INTO user_platform_roles (user_id, role, updated_at) VALUES ('u-ada', 'superadmin', 0)",
  "INSERT INTO session (id, token, user_id, expires_at, created_at, updated_at, credential_generation) VALUES ('s-ada', 'token-ada', 'u-ada', 4102444800000, 0, 0, 1)",
  "INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES ('v-cy', 'synthetic-identifier', 'u-cy', 4102444800000, 0, 0)",
]

/** Users, provider links, memberships and sessions as a Deployment accumulates them. */
function seedHistory(sqlite: Database.Database) {
  insertUser(sqlite, 'u-ada', 'Ada@Example.test', true)
  insertUser(sqlite, 'u-bob', ' bob@example.test\t', false)
  insertUser(sqlite, 'u-cy', 'cy@example.test', false)
  for (const statement of historyRows) sqlite.prepare(statement).run()
}

function snapshot(sqlite: Database.Database) {
  return historyQueries.map((query) => sqlite.prepare(query).all())
}

function totalChanges(sqlite: Database.Database): unknown {
  return sqlite.prepare('SELECT total_changes()').pluck().get()
}

describe('login_addresses adoption', () => {
  it('reserves each primary for its User and changes no identity, membership, provider or flag', async () => {
    const sqlite = storeWithoutLoginAddresses()
    seedHistory(sqlite)
    const before = snapshot(sqlite)
    const db = repoDb(sqlite)
    expect(await countLoginAddressAdoptionConflicts(db)).toEqual({
      collidingAddresses: 0,
      collidingUsers: 0,
      unsupportedUsers: 0,
    })
    expect(await findLoginAddressAdoptionConflicts(db)).toEqual({ collisions: [], unsupported: [] })

    applyLoginAddresses(sqlite)

    expect(snapshot(sqlite)).toEqual(before)
    expect(loginAddressRows(sqlite)).toEqual([
      { address: 'ada@example.test', user_id: 'u-ada', kind: 'primary' },
      { address: 'bob@example.test', user_id: 'u-bob', kind: 'primary' },
      { address: 'cy@example.test', user_id: 'u-cy', kind: 'primary' },
    ])
    expect(tableNames(sqlite)).not.toContain('_kit_login_address_preflight')
    expect(sqlite.prepare('SELECT count(*) FROM login_address_guard').pluck().get()).toBe(0)
    expect(await userLoginAddress(db, 'u-bob', 'BOB@example.test')).toEqual({
      kind: 'primary',
      verified: false,
    })
    expect(await listUserLoginAddresses(db, 'u-cy')).toEqual({
      primary: { address: 'cy@example.test', verified: false },
      secondaries: [],
    })
  })

  it('stops on a normalized collision, naming only User ids and editing nothing', async () => {
    const sqlite = storeWithoutLoginAddresses()
    seedHistory(sqlite)
    insertUser(sqlite, 'u-ada-2', ' ada@example.test', false)
    insertUser(sqlite, 'u-ada-3', 'ADA@EXAMPLE.TEST', true)
    insertUser(sqlite, 'u-cy-2', 'Cy@example.test', true)
    const before = snapshot(sqlite)
    const tables = tableNames(sqlite)
    const db = repoDb(sqlite)

    const changes = totalChanges(sqlite)
    const counts = await countLoginAddressAdoptionConflicts(db)
    const conflicts = await findLoginAddressAdoptionConflicts(db)
    expect(totalChanges(sqlite)).toBe(changes)
    expect(counts).toEqual({ collidingAddresses: 2, collidingUsers: 5, unsupportedUsers: 0 })
    expect(conflicts).toEqual({
      collisions: [
        ['u-ada', 'u-ada-2', 'u-ada-3'],
        ['u-cy', 'u-cy-2'],
      ],
      unsupported: [],
    })
    expect(JSON.stringify(conflicts)).not.toContain('example.test')

    expect(() => applyLoginAddresses(sqlite)).toThrow(
      'CHECK constraint failed: colliding_users = 0',
    )
    expect(snapshot(sqlite)).toEqual(before)
    expect(tableNames(sqlite)).toEqual(tables)
    await expect(findLoginAddressHolder(db, 'ada@example.test')).rejects.toThrow()
  })

  it('stops on a primary outside printable ASCII without folding or transliterating it', async () => {
    const sqlite = storeWithoutLoginAddresses()
    seedHistory(sqlite)
    insertUser(sqlite, 'u-kelvin', '\u212Ay@example.test', true)
    insertUser(sqlite, 'u-ky', 'ky@example.test', true)
    insertUser(sqlite, 'u-zoe', 'Zoë@example.test', true)
    const before = snapshot(sqlite)
    const db = repoDb(sqlite)

    expect(await countLoginAddressAdoptionConflicts(db)).toEqual({
      collidingAddresses: 0,
      collidingUsers: 0,
      unsupportedUsers: 2,
    })
    expect(await findLoginAddressAdoptionConflicts(db)).toEqual({
      collisions: [],
      unsupported: ['u-kelvin', 'u-zoe'],
    })
    expect(loginAddressKey('\u212Ay@example.test')).toBeNull()

    expect(() => applyLoginAddresses(sqlite)).toThrow(
      'CHECK constraint failed: unsupported_users = 0',
    )
    expect(snapshot(sqlite)).toEqual(before)
    expect(tableNames(sqlite)).not.toContain('login_address')
  })

  it('draws one supported set in the read-only check, the migration and the server checks', async () => {
    const sqlite = storeWithoutLoginAddresses()
    const insert = sqlite.prepare(
      'INSERT INTO "user" (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
    )
    const expected = new Map<string, string | null>()
    sqlite.transaction(() => {
      for (let codePoint = 1; codePoint <= 0xffff; codePoint++) {
        if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue
        const character = String.fromCharCode(codePoint)
        const email = `${character}U${codePoint}@example.test${character}`
        insert.run(`cp-${codePoint}`, 'Synthetic', email)
        expected.set(`cp-${codePoint}`, loginAddressKey(email))
      }
    })()
    const refused = [...expected].filter(([, key]) => key === null).map(([id]) => id)
    const db = repoDb(sqlite)

    const conflicts = await findLoginAddressAdoptionConflicts(db)
    expect(conflicts.collisions).toEqual([])
    expect(conflicts.unsupported).toEqual(refused.sort())
    expect((await countLoginAddressAdoptionConflicts(db)).unsupportedUsers).toBe(refused.length)
    expect(() => applyLoginAddresses(sqlite)).toThrow('unsupported_users = 0')

    sqlite
      .prepare('DELETE FROM "user" WHERE id IN (SELECT value FROM json_each(?))')
      .run(JSON.stringify(refused))
    applyLoginAddresses(sqlite)
    const stored = new Map(loginAddressRows(sqlite).map((row) => [row.user_id, row.address]))
    expect(stored).toEqual(new Map([...expected].filter(([, key]) => key !== null)))
  })
})
