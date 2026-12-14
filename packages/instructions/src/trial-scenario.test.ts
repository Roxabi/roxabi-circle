/** ADR-0032 D10, the trial steps of go-silex/unkillable-kit#752, on fresh and upgraded stores. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appendInstructionRevision, listInstructionTrials, readInstructionTrial } from './repos'
import {
  captureLogs,
  edit,
  exhausted,
  faultyD1,
  invalid,
  isFinish,
  isReservation,
  noMarker,
  scriptedInference,
  spend,
  trialRows,
  tryRevision,
  unconfirmed,
  valid,
} from './test/inference'
import {
  copyStore,
  fixtureDefinitions,
  orgA,
  orgATitle,
  orgB,
  type Store,
  stores,
} from './test/stores'

const step9Day = Date.parse('2026-03-10T09:00:00.000Z')
const newDay = Date.parse('2026-03-11T09:00:00.000Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(step9Day)
})
afterEach(() => {
  vi.useRealTimers()
})

/** Steps 1 to 9 without activation, which go-silex/unkillable-kit#753 adds. */
async function throughStep9(open: () => Store) {
  const store = open()
  const logs = captureLogs()
  // Step 3: r1 against null, r2 against r1.
  const r1 = await edit(store, orgA, null, 'marker-r1')
  const r2 = await edit(store, orgA, r1, 'marker-r2')
  // Step 5: first output invalid, second valid.
  const ai = scriptedInference([invalid(), valid()])
  const step5 = await tryRevision(store, { scope: orgA, revisionId: r1, ai })
  expect(step5).toEqual({
    ok: true,
    trialId: expect.any(String),
    outcome: 'succeeded',
    preview: { summary: 'marker-preview:marker-output-valid' },
  })
  if (!step5.ok) throw new Error('step 5')
  expect(ai.calls).toHaveLength(2)
  for (const call of ai.calls) {
    expect(call.model).toBe('dynamic/trial')
    expect(call.inputs).toEqual({
      messages: [{ role: 'user', content: 'marker-r1\nmarker-input' }],
      max_tokens: 64,
    })
    expect(call.options.gateway).toEqual({ id: 'gateway-synthetic', collectLog: false })
  }
  expect(await readInstructionTrial(store.d1, { scope: orgA, trialId: step5.trialId })).toEqual({
    ok: true,
    trial: {
      id: step5.trialId,
      revisionId: r1,
      actorId: 'actor-1',
      day: '2026-03-10',
      reservedAt: step9Day,
      profile: 'trial',
      ceiling: { attempts: 2, outputTokens: 64, totalTokens: 256 },
      outcome: 'succeeded',
      failure: null,
      attempts: 2,
      tokens: 20,
      finishedAt: step9Day,
    },
  })
  noMarker(trialRows(store))
  expect(logs.join('\n')).not.toContain('marker-')
  // Step 8, trial part: r2 succeeds too.
  const r2Trial = scriptedInference([valid()])
  expect(await tryRevision(store, { scope: orgA, revisionId: r2, ai: r2Trial })).toMatchObject({
    outcome: 'succeeded',
  })
  // Step 9, copy part: a copy of default v2 as r3, then its trial.
  const v2 = fixtureDefinitions({ version: 'v2', summary: 'marker-default-v2' })
  const copy = await appendInstructionRevision(store.d1, {
    scope: orgA,
    expectedHeadId: r2,
    revision: { origin: 'default-copy' },
    actorId: 'actor-1',
    definitions: v2,
  })
  expect(copy).toMatchObject({ ok: true, revision: { defaultVersion: 'v2' } })
  if (!copy.ok) throw new Error('step 9')
  const r3 = copy.revision.id
  const r3Trial = scriptedInference([valid()])
  expect(
    await tryRevision(store, { scope: orgA, revisionId: r3, ai: r3Trial, definitions: v2 }),
  ).toMatchObject({ outcome: 'succeeded' })
  expect(r3Trial.calls[0]?.inputs.messages[0]?.content).toBe('marker-default-v2\nmarker-input')
  // Each later step starts from a copy of this store, on a new UTC day.
  return () => {
    vi.setSystemTime(newDay)
    return { store: copyStore(store), r1, r2, r3, step5: step5.trialId }
  }
}

describe.each(stores)('D10 trial steps on a %s store', (_, open) => {
  it('step 10: five trials per Organization and UTC day, across Automations', async () => {
    const { store, r1 } = (await throughStep9(open))()
    const title = await edit(store, orgATitle, null, 'marker-title')
    const ai = scriptedInference(Array.from({ length: 5 }, () => valid()))
    for (const [scope, revisionId] of [
      [orgA, r1],
      [orgATitle, title],
      [orgA, r1],
      [orgATitle, title],
      [orgA, r1],
    ] as const)
      expect(await tryRevision(store, { scope, revisionId, ai })).toMatchObject({ ok: true })
    expect(await tryRevision(store, { scope: orgATitle, revisionId: title, ai })).toEqual({
      ok: false,
      reason: 'trial-quota-exhausted',
    })
    await exhausted(store, r1)
    expect(ai.calls).toHaveLength(5)
    const b = await edit(store, orgB, null, 'marker-b')
    const other = scriptedInference([valid()])
    expect(await tryRevision(store, { scope: orgB, revisionId: b, ai: other })).toMatchObject({
      outcome: 'succeeded',
    })
    vi.setSystemTime(Date.parse('2026-03-11T23:59:59.999Z'))
    await exhausted(store, r1)
    vi.setSystemTime(Date.parse('2026-03-12T00:00:00.000Z'))
    await spend(store, r1, 5)
    await exhausted(store, r1)
  })

  it('step 11: of two requests for the last slot, exactly one reserves', async () => {
    const { store, r1, r2 } = (await throughStep9(open))()
    await spend(store, r1, 4)
    const ai = scriptedInference([valid(), valid()])
    const raced = await Promise.all([
      tryRevision(store, { scope: orgA, revisionId: r1, ai }),
      tryRevision(store, { scope: orgA, revisionId: r2, ai }),
    ])
    expect(raced.filter((result) => result.ok)).toHaveLength(1)
    expect(raced.filter((result) => !result.ok)).toEqual([
      { ok: false, reason: 'trial-quota-exhausted' },
    ])
    expect(ai.calls).toHaveLength(1)
    expect(trialRows(store).filter((row) => row.day === '2026-03-11')).toHaveLength(5)
  })

  it('step 12: usage above the ceiling and a 429 end the trial without evidence', async () => {
    const { store, r3 } = (await throughStep9(open))()
    const r4 = await edit(store, orgA, r3, 'marker-r4')
    const over = scriptedInference([{ text: 'marker-output-valid', tokens: 257 }])
    expect(await tryRevision(store, { scope: orgA, revisionId: r4, ai: over })).toEqual({
      ok: true,
      trialId: expect.any(String),
      outcome: 'failed',
      failure: 'ceiling-exceeded',
    })
    const refused = scriptedInference([{ status: 429 }, valid()])
    expect(await tryRevision(store, { scope: orgA, revisionId: r4, ai: refused })).toMatchObject({
      outcome: 'failed',
      failure: 'budget-refused',
    })
    expect(refused.calls).toHaveLength(1)
    const listed = await listInstructionTrials(store.d1, { scope: orgA, revisionId: r4 })
    expect(
      listed.page.items.map((trial) => `${trial.outcome}:${trial.failure}:${trial.tokens}`).sort(),
    ).toEqual(['failed:budget-refused:0', 'failed:ceiling-exceeded:257'])
  })

  it('step 13: another Organization reads neither the revision nor the trial', async () => {
    const { store, r1, step5 } = (await throughStep9(open))()
    const ai = scriptedInference([valid()])
    expect(await tryRevision(store, { scope: orgB, revisionId: r1, ai })).toEqual({
      ok: false,
      reason: 'revision-not-found',
    })
    expect(ai.calls).toHaveLength(0)
    for (const scope of [orgB, orgATitle]) {
      expect(await readInstructionTrial(store.d1, { scope, trialId: step5 })).toEqual({
        ok: false,
        reason: 'trial-not-found',
      })
      expect((await listInstructionTrials(store.d1, { scope })).page.items).toEqual([])
    }
    expect(await readInstructionTrial(store.d1, { scope: orgA, trialId: step5 })).toMatchObject({
      ok: true,
    })
    await spend(store, r1, 5)
  })

  it('step 15: interrupted trials leave only their stored state', async () => {
    const { store, r3 } = (await throughStep9(open))()
    const r4 = await edit(store, orgA, r3, 'marker-r4')
    const r5 = await edit(store, orgA, r4, 'marker-r5')
    for (const revisionId of [r4, r5])
      expect(
        (await listInstructionTrials(store.d1, { scope: orgA, revisionId })).page.items,
      ).toEqual([])
    let finishes = 0
    const db = faultyD1(store, (sql) => {
      if (!isFinish(sql)) return
      finishes += 1
      return finishes === 1 ? 'rollback' : 'lose-ack'
    })
    const ai = scriptedInference([valid(), valid()])
    const ids = await Promise.all([
      unconfirmed(tryRevision(store, { db, scope: orgA, revisionId: r4, ai })),
      unconfirmed(tryRevision(store, { db, scope: orgA, revisionId: r5, ai })),
    ])
    expect(ai.calls).toHaveLength(2)
    const reads = await Promise.all(
      ids.map((trialId) => readInstructionTrial(store.d1, { scope: orgA, trialId })),
    )
    const trials = reads.map((read) => (read.ok ? read.trial : null))
    expect(trials.map((trial) => trial?.revisionId)).toEqual([r4, r5])
    expect(trials.map((trial) => trial?.outcome).sort()).toEqual(['succeeded', 'unfinished'])
    for (const trial of trials) {
      const evidence = await listInstructionTrials(store.d1, {
        scope: orgA,
        revisionId: trial?.revisionId ?? '',
      })
      expect(evidence.page.items.map((item) => item.outcome)).toEqual([trial?.outcome])
    }
    const rollback = faultyD1(store, (sql) => (isReservation(sql) ? 'rollback' : undefined))
    const third = scriptedInference([valid()])
    const lost = await unconfirmed(
      tryRevision(store, { db: rollback, scope: orgA, revisionId: r4, ai: third }),
    )
    expect(third.calls).toHaveLength(0)
    expect(new Set([...ids, lost]).size).toBe(3)
    expect(await readInstructionTrial(store.d1, { scope: orgA, trialId: lost })).toEqual({
      ok: false,
      reason: 'trial-not-found',
    })
    // Two charges stand, the rolled-back reservation none: three trials remain today.
    await spend(store, r4, 3)
    await exhausted(store, r4)
  })

  it('step 18: App callbacks that throw leak nothing; only a started trial is charged', async () => {
    const { store, r1 } = (await throughStep9(open))()
    const logs = captureLogs()
    const before = trialRows(store).length
    const ai = scriptedInference([valid()])
    const failedPrompt = await tryRevision(store, {
      scope: orgA,
      revisionId: r1,
      ai,
      buildPrompt: () => {
        throw new Error('marker-build-prompt')
      },
    }).catch((error: unknown) => error)
    expect(failedPrompt).toMatchObject({ code: 'PROMPT_FAILED', message: 'PROMPT_FAILED' })
    noMarker(failedPrompt)
    expect(ai.calls).toHaveLength(0)
    expect(trialRows(store)).toHaveLength(before)
    const failedValidation = await tryRevision(store, {
      scope: orgA,
      revisionId: r1,
      ai,
      validate: () => {
        throw new Error('marker-validate')
      },
    })
    expect(failedValidation).toMatchObject({ outcome: 'failed', failure: 'validator-error' })
    noMarker(failedValidation, trialRows(store))
    expect(trialRows(store)).toHaveLength(before + 1)
    expect(logs.join('\n')).not.toContain('marker-')
  })
})
