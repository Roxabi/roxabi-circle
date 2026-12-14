/** Synthetic stores for the `instructions` set: fresh, upgraded and without the set. */
import { kitSchemaFiles, readKitSchemaSql } from '@kit/db/kit-schema'
import { createSqliteD1, type SqliteD1 } from '@kit/db/testing'
import Database from 'better-sqlite3'
import { onTestFinished } from 'vitest'
import { defineInstructionAutomations } from '../definitions'

const historyFile = '0038_instruction_history.sql'

export type Store = { sqlite: Database.Database; d1: SqliteD1 }

function open(files: string[]): Store {
  const sqlite = new Database(':memory:')
  onTestFinished(() => {
    if (sqlite.open) sqlite.close()
  })
  sqlite.pragma('foreign_keys = ON')
  for (const file of files) sqlite.exec(readKitSchemaSql(file))
  return { sqlite, d1: createSqliteD1(sqlite) }
}

/** Every Kit file before the set, as a Deployment holds it before adoption. */
export function storeWithoutInstructions(): Store {
  return open(kitSchemaFiles().filter((file) => file < historyFile))
}

/** Applies the module as one migration: all of it or nothing, like `wrangler d1 migrations apply`. */
function applyHistory(store: Store): void {
  store.sqlite.transaction(() => store.sqlite.exec(readKitSchemaSql(historyFile)))()
}

/** Every Kit file in catalog order. */
function freshStore(): Store {
  return open(kitSchemaFiles())
}

/** A store with prior Kit data, then the set applied on top. */
function upgradedStore(): Store {
  const store = storeWithoutInstructions()
  store.sqlite
    .prepare(
      'INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
    )
    .run('user-synthetic', 'Synthetic', 'synthetic@example.test')
  applyHistory(store)
  return store
}

export const stores = [
  ['fresh', freshStore],
  ['upgraded', upgradedStore],
] as const

/** D10 fixture: two Automations with default `v1`, Profile `trial`, 2 attempts, 64/256 tokens. */
export function fixtureDefinitions(defaults: { summary?: string; version?: string } = {}) {
  const inference = { profile: 'trial', attempts: 2, outputTokens: 64, totalTokens: 256 }
  return defineInstructionAutomations([
    {
      key: 'example.summary',
      inference,
      default: {
        version: defaults.version ?? 'v1',
        content: defaults.summary ?? 'marker-default-summary-v1',
      },
    },
    {
      key: 'example.title',
      inference,
      default: { version: 'v1', content: 'marker-default-title-v1' },
    },
  ])
}

export const orgA = { organizationId: 'org-a', automationKey: 'example.summary' } as const
export const orgB = { organizationId: 'org-b', automationKey: 'example.summary' } as const
export const orgATitle = { organizationId: 'org-a', automationKey: 'example.title' } as const

export function revisionCount(store: Store): number {
  const row = store.sqlite.prepare('SELECT count(*) AS n FROM kit_instruction_revisions').get() as {
    n: number
  }
  return row.n
}
