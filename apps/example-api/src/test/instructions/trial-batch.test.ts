import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { URL } from 'node:url'
import { prepareD1BatchAssertion } from '@kit/db'
import { defineInstructionAutomations } from '@kit/instructions'
import {
  appendInstructionRevision,
  readInstructionTrial,
  runInstructionTrial,
} from '@kit/instructions/repos'
import { sql } from 'drizzle-orm'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { getPlatformProxy, unstable_splitSqlQuery } from 'wrangler'

const historyFile = '0038_instruction_history.sql'
const trialFile = '0039_instruction_trials.sql'
const definitions = defineInstructionAutomations([
  {
    key: 'example.summary',
    inference: { profile: 'trial', attempts: 2, outputTokens: 64, totalTokens: 256 },
    default: { version: 'v1', content: 'marker-default' },
  },
])
const scope = { organizationId: 'org-a', automationKey: 'example.summary' }

function unconfirmedTrialId(failure: unknown): string {
  if (
    !failure ||
    typeof failure !== 'object' ||
    !('trialId' in failure) ||
    typeof failure.trialId !== 'string'
  ) {
    throw new Error('missing unconfirmed trial id')
  }
  return failure.trialId
}

describe.each(['fresh', 'upgraded'] as const)(
  'native D1 instruction trials on a %s store',
  (kind) => {
    it('guards reservations, enforces quota and keeps trial content out of storage', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'kit-instruction-trials-'))
      onTestFinished(() => rm(dir, { recursive: true, force: true }))
      const configPath = join(dir, 'wrangler.json')
      await writeFile(
        configPath,
        JSON.stringify({
          name: 'instruction-trials-test',
          compatibility_date: '2026-07-01',
          d1_databases: [
            { binding: 'DB', database_name: 'instruction-trials-test', database_id: 'local' },
          ],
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
      const migrations = new URL('../../../migrations/', import.meta.url)
      const files = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort()
      expect(files).toContain(historyFile)
      expect(files).toContain(trialFile)
      async function apply(file: string) {
        const statements = unstable_splitSqlQuery(await readFile(new URL(file, migrations), 'utf8'))
        await d1.batch(statements.map((statement) => d1.prepare(statement)))
      }
      async function seed() {
        const revision = await appendInstructionRevision(d1, {
          scope,
          expectedHeadId: null,
          revision: { origin: 'edit', content: 'marker-instructions' },
          actorId: 'actor-1',
          definitions,
        })
        if (!revision.ok) throw new Error('unexpected revision refusal')
        await d1
          .prepare(
            'INSERT INTO demo_items (id, subject, code, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .bind('authorization', 'test', 'authorization', 'allowed', 1_000, 1_000)
          .run()
        return revision.revision.id
      }
      let revisionId: string | undefined
      for (const file of files) {
        if (kind === 'upgraded' && file === trialFile) revisionId = await seed()
        await apply(file)
      }
      revisionId ??= await seed()

      vi.useFakeTimers({ toFake: ['Date'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      vi.setSystemTime(new Date('2026-03-10T12:00:00.000Z'))
      const run = vi.fn(
        async (
          _model: string,
          _inputs: { max_tokens?: number },
          _options: { gateway: { collectLog: boolean } },
        ) =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'marker-output' } }],
              usage: { total_tokens: 10 },
            }),
            { status: 200 },
          ),
      )
      const deps = {
        db: d1,
        ai: { run },
        inferConfig: {
          gatewayId: 'gateway-synthetic',
          profiles: [{ name: 'trial', collectLog: true }],
        },
      }
      const precondition = () =>
        prepareD1BatchAssertion(
          d1,
          sql`NOT EXISTS (SELECT 1 FROM demo_items WHERE id = ${'authorization'} AND label = ${'allowed'})`,
        )
      const input = {
        scope,
        revisionId,
        input: 'marker-input',
        buildPrompt: ({ instructions, input }: { instructions: string; input: string }) =>
          `${instructions} ${input}`,
        validate: ({ output }: { input: string; output: string }) =>
          output === 'marker-output'
            ? ({ valid: true, preview: 'marker-preview' } as const)
            : ({ valid: false } as const),
        actorId: 'actor-1',
        definitions,
      }
      const first = await runInstructionTrial(deps, { ...input, precondition: precondition() })
      expect(first).toMatchObject({ ok: true, outcome: 'succeeded', preview: 'marker-preview' })
      if (!first.ok) throw new Error('unexpected trial refusal')
      expect(await readInstructionTrial(d1, { scope, trialId: first.trialId })).toMatchObject({
        ok: true,
        trial: { outcome: 'succeeded', attempts: 1 },
      })
      expect(run).toHaveBeenCalledTimes(1)
      expect(run.mock.calls[0]).toMatchObject([
        'dynamic/trial',
        { max_tokens: 64 },
        { gateway: { collectLog: false } },
      ])

      await d1
        .prepare('UPDATE demo_items SET label = ? WHERE id = ?')
        .bind('revoked', 'authorization')
        .run()
      let failure: unknown
      try {
        await runInstructionTrial(deps, { ...input, precondition: precondition() })
      } catch (error) {
        failure = error
      }
      expect(failure).toMatchObject({ code: 'TRIAL_UNCONFIRMED', trialId: expect.any(String) })
      const trialId = unconfirmedTrialId(failure)
      expect(await readInstructionTrial(d1, { scope, trialId })).toEqual({
        ok: false,
        reason: 'trial-not-found',
      })
      expect(run).toHaveBeenCalledTimes(1)
      await d1
        .prepare('UPDATE demo_items SET label = ? WHERE id = ?')
        .bind('allowed', 'authorization')
        .run()

      for (let count = 1; count < 4; count++) {
        expect(
          await runInstructionTrial(deps, { ...input, precondition: precondition() }),
        ).toMatchObject({ ok: true, outcome: 'succeeded', preview: 'marker-preview' })
      }
      expect(run).toHaveBeenCalledTimes(4)
      const raced = await Promise.all([
        runInstructionTrial(deps, { ...input, precondition: precondition() }),
        runInstructionTrial(deps, { ...input, precondition: precondition() }),
      ])
      expect(raced.filter((result) => result.ok)).toMatchObject([
        { ok: true, outcome: 'succeeded', preview: 'marker-preview' },
      ])
      expect(raced.filter((result) => !result.ok)).toEqual([
        { ok: false, reason: 'trial-quota-exhausted' },
      ])
      expect(run).toHaveBeenCalledTimes(5)
      await expect(
        d1
          .prepare(
            'INSERT INTO kit_instruction_trials (id, org_id, automation_key, revision_id, actor_id, day, reserved_at, profile, max_attempts, output_tokens, total_tokens, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
          )
          .bind(
            'raw-trial',
            scope.organizationId,
            scope.automationKey,
            revisionId,
            'actor-1',
            '2026-03-10',
            Date.now(),
            'trial',
            2,
            64,
            256,
          )
          .run(),
      ).rejects.toThrow()
      const rows = await d1.prepare('SELECT * FROM kit_instruction_trials').all()
      expect(rows.results).toHaveLength(5)
      expect(JSON.stringify(rows.results)).not.toContain('marker-')
    }, 30_000)
  },
)
