/** Synthetic stores for the `login_addresses` set: fresh, upgraded and without the set. */
import { kitSchemaFiles, readKitSchemaSql } from '@kit/db/kit-schema'
import { createSqliteD1 } from '@kit/db/testing'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/d1'
import { onTestFinished } from 'vitest'
import type { KitRepoDb } from '../repos/db-type'

export const loginAddressesFile = '0036_login_addresses.sql'
export const loginAddressRequestsFile = '0037_login_address_requests.sql'

/** Code points `String.prototype.trim` removes: the migration trims exactly these. */
export const trimmedCodePoints = [
  9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201,
  8202, 8232, 8233, 8239, 8287, 12288, 65279,
]

/** A store migrated with every Kit file before the set, as a Deployment holds it before adoption. */
export function storeWithoutLoginAddresses(path = ':memory:'): Database.Database {
  const sqlite = new Database(path)
  onTestFinished(() => {
    if (sqlite.open) sqlite.close()
  })
  sqlite.pragma('foreign_keys = ON')
  sqlite.pragma('synchronous = OFF')
  for (const file of kitSchemaFiles().filter((name) => name < loginAddressesFile))
    sqlite.exec(readKitSchemaSql(file))
  return sqlite
}

/** Applies the set as one migration: all of it or nothing, like `wrangler d1 migrations apply`. */
export function applyLoginAddresses(sqlite: Database.Database): void {
  sqlite.transaction(() => sqlite.exec(readKitSchemaSql(loginAddressesFile)))()
}

/** Both modules of the set, in catalog order. */
export function storeWithLoginAddresses(path?: string): Database.Database {
  const sqlite = storeWithoutLoginAddresses(path)
  applyLoginAddresses(sqlite)
  sqlite.exec(readKitSchemaSql(loginAddressRequestsFile))
  return sqlite
}

export function repoDb(sqlite: Database.Database): KitRepoDb {
  return drizzle(createSqliteD1(sqlite) as Parameters<typeof drizzle>[0])
}

export function insertUser(
  sqlite: Database.Database,
  id: string,
  email: string,
  verified = true,
): void {
  sqlite
    .prepare(
      'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)',
    )
    .run(id, `User ${id}`, email, verified ? 1 : 0)
}

/** Inserts a verified secondary the way a Kit writer will, after proof (ADR-0031 D4). */
export function insertSecondary(sqlite: Database.Database, userId: string, address: string): void {
  sqlite
    .prepare("INSERT INTO login_address (address, user_id, kind) VALUES (?, ?, 'secondary')")
    .run(address, userId)
}

export function tableNames(sqlite: Database.Database): string[] {
  const rows = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger') ORDER BY name")
    .pluck()
    .all()
  return rows.map(String)
}

export function loginAddressRows(sqlite: Database.Database) {
  return sqlite
    .prepare('SELECT address, user_id, kind FROM login_address ORDER BY address')
    .all() as { address: string; user_id: string; kind: string }[]
}
