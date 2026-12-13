import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { URL } from 'node:url'
import { createDb } from '@kit/db'
import { expect, it, onTestFinished } from 'vitest'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'
import { schema } from '../db/schema'
import { ensureDefaultBoard } from '../services/task-board'

it('atomically initializes and repairs the main board without changing other boards', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kit-task-board-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const configPath = join(dir, 'wrangler.json')
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'task-board-test',
      compatibility_date: '2026-07-01',
      d1_databases: [{ binding: 'DB', database_name: 'task-board-test', database_id: 'local' }],
    }),
  )
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    configPath,
    envFiles: [],
    persist: false,
    remoteBindings: false,
  })
  onTestFinished(() => proxy.dispose())
  const d1 = proxy.env.DB
  const migrations = new URL('../../migrations/', import.meta.url)
  for (const file of (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()) {
    const statements = unstable_splitSqlQuery(await readFile(new URL(file, migrations), 'utf8'))
    await d1.batch(statements.map((statement) => d1.prepare(statement)))
  }
  const db = createDb(d1, schema)
  const stages = async (org: string) =>
    (
      await d1
        .prepare(
          'SELECT id, label, position, is_default, is_terminal FROM kit_task_stages WHERE org_id = ? AND board_key = ? ORDER BY position, id',
        )
        .bind(org, 'main')
        .all()
    ).results
  const assertCatalog = async (org: string) => {
    expect(await stages(org)).toEqual([
      { id: expect.any(String), label: 'Todo', position: 0, is_default: 1, is_terminal: 0 },
      { id: expect.any(String), label: 'Doing', position: 1, is_default: 0, is_terminal: 0 },
      { id: expect.any(String), label: 'Done', position: 2, is_default: 0, is_terminal: 1 },
    ])
  }

  await Promise.all(Array.from({ length: 8 }, () => ensureDefaultBoard(db, 'race')))
  await assertCatalog('race')

  await d1
    .prepare(`CREATE TRIGGER fail_stage BEFORE INSERT ON kit_task_stages
    WHEN NEW.org_id = 'failure' AND NEW.label = 'Doing'
    BEGIN SELECT RAISE(ABORT, 'injected failure'); END`)
    .run()
  await expect(ensureDefaultBoard(db, 'failure')).rejects.toThrow()
  expect(await stages('failure')).toEqual([])
  await d1.prepare('DROP TRIGGER fail_stage').run()
  await ensureDefaultBoard(db, 'failure')
  await assertCatalog('failure')

  await d1.batch([
    d1.prepare(`INSERT INTO kit_task_stages VALUES
      ('a', 'legacy', 'main', 'Todo', 0, 1, 0, 1, 1),
      ('b', 'legacy', 'main', 'Todo', 0, 1, 0, 1, 1),
      ('c', 'legacy', 'main', 'Done', 2, 0, 1, 1, 1),
      ('d', 'legacy', 'main', 'Done', 2, 0, 1, 1, 1),
      ('custom', 'legacy', 'custom', 'Custom', 4, 1, 1, 1, 1)`),
    d1.prepare(`INSERT INTO kit_tasks
      (id, org_id, title, board_key, stage_id, created_by, created_at, updated_at) VALUES
      ('task1', 'legacy', 'Task one', 'main', 'b', 'actor', 1, 1),
      ('task2', 'legacy', 'Task two', 'main', 'd', 'actor', 1, 1),
      ('task3', 'legacy', 'Custom task', 'custom', 'custom', 'actor', 1, 1)`),
  ])
  await Promise.all([ensureDefaultBoard(db, 'legacy'), ensureDefaultBoard(db, 'legacy')])
  await assertCatalog('legacy')
  expect(
    (await d1.prepare('SELECT id, stage_id FROM kit_tasks ORDER BY id').all()).results,
  ).toEqual([
    { id: 'task1', stage_id: 'a' },
    { id: 'task2', stage_id: 'c' },
    { id: 'task3', stage_id: 'custom' },
  ])
  const custom = await d1.prepare("SELECT * FROM kit_task_stages WHERE id = 'custom'").first()
  expect(custom).toEqual({
    id: 'custom',
    org_id: 'legacy',
    board_key: 'custom',
    label: 'Custom',
    position: 4,
    is_default: 1,
    is_terminal: 1,
    created_at: 1,
    updated_at: 1,
  })
  await ensureDefaultBoard(db, 'legacy')
  await assertCatalog('legacy')
}, 30_000)
