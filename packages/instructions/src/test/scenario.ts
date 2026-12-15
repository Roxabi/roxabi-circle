/** ADR-0032 D10 steps 1 to 9 on one store; steps 10 to 18 start from a copy of it. */
import { expect, vi } from 'vitest'
import { appendInstructionRevision, readInstructionRevision, readInstructionTrial } from '../repos'
import {
  captureLogs,
  edit,
  invalid,
  noMarker,
  scriptedInference,
  trialRows,
  tryRevision,
  valid,
} from './inference'
import { activate, admit, resolve, rows, selectionOf } from './selection'
import { copyStore, fixtureDefinitions, orgA, type Store } from './stores'

export const step9Day = Date.parse('2026-03-10T09:00:00.000Z')
const newDay = Date.parse('2026-03-11T09:00:00.000Z')

/**
 * Runs steps 1 to 9 under fake `Date` at `step9Day` and returns a function that starts a later
 * step: a copy of the store after step 9, on a new UTC day.
 */
export async function throughStep9(open: () => Store) {
  // Step 1: the set applies on this fresh or upgraded store.
  const store = open()
  const logs = captureLogs()

  // Step 2: admit job-1 in org-a, then again.
  expect(await admit(store, orgA, 'job-1')).toEqual({
    ok: true,
    pin: { source: 'default', defaultVersion: 'v1' },
    created: true,
  })
  expect(await admit(store, orgA, 'job-1')).toEqual({
    ok: true,
    pin: { source: 'default', defaultVersion: 'v1' },
    created: false,
  })
  expect(rows(store, 'pins')).toHaveLength(1)

  // Step 3: r1 against null, a second writer against null, r2 against r1.
  const r1 = await edit(store, orgA, null, 'marker-r1')
  expect(
    await appendInstructionRevision(store.d1, {
      scope: orgA,
      expectedHeadId: null,
      revision: { origin: 'edit', content: 'marker-second-writer' },
      actorId: 'actor-1',
      definitions: fixtureDefinitions(),
    }),
  ).toEqual({ ok: false, reason: 'head-conflict' })
  const r2 = await edit(store, orgA, r1, 'marker-r2')

  // Step 4: r1 is untested.
  expect(await activate(store, orgA, r1, 0)).toEqual({ ok: false, reason: 'revision-not-tested' })
  expect(await selectionOf(store, orgA)).toEqual({ version: 0, active: null })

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

  // Step 6: activate r1 at version 0, then admit job-2.
  expect(await activate(store, orgA, r1, 0)).toEqual({ ok: true, revisionId: r1, version: 1 })
  expect(await admit(store, orgA, 'job-2')).toEqual({
    ok: true,
    pin: { source: 'revision', revisionId: r1 },
    created: true,
  })

  // Step 7: ship default v2; job-1 still resolves v1. Reusing v1 for other content is refused.
  const v2 = fixtureDefinitions({ version: 'v2', summary: 'marker-default-v2' })
  expect(await admit(store, orgA, 'job-3', v2)).toEqual({
    ok: true,
    pin: { source: 'revision', revisionId: r1 },
    created: true,
  })
  expect(await resolve(store, orgA, 'job-1')).toEqual({
    ok: true,
    pin: { source: 'default', defaultVersion: 'v1' },
    content: 'marker-default-summary-v1',
  })
  const reusedV1 = fixtureDefinitions({ summary: 'marker-default-reused-v1' })
  const pinsBefore = rows(store, 'pins')
  expect(await admit(store, orgA, 'job-4', reusedV1)).toEqual({
    ok: false,
    reason: 'default-version-conflict',
  })
  expect(rows(store, 'pins')).toEqual(pinsBefore)
  expect(rows(store, 'defaults').map((row) => [row.version, row.content])).toEqual([
    ['v1', 'marker-default-summary-v1'],
    ['v2', 'marker-default-v2'],
  ])

  // Step 8: try and activate r2 at 1; roll back to r1 at 2; a request made at 1 is stale.
  const r2Trial = scriptedInference([valid()])
  expect(await tryRevision(store, { scope: orgA, revisionId: r2, ai: r2Trial })).toMatchObject({
    outcome: 'succeeded',
  })
  expect(await activate(store, orgA, r2, 1)).toEqual({ ok: true, revisionId: r2, version: 2 })
  expect(await activate(store, orgA, r1, 2)).toEqual({ ok: true, revisionId: r1, version: 3 })
  expect(await activate(store, orgA, r2, 1)).toEqual({ ok: false, reason: 'selection-conflict' })
  expect(await selectionOf(store, orgA)).toEqual({ version: 3, active: r1 })

  // Step 9: a copy of default v2 as r3, its trial and its activation.
  const copy = await appendInstructionRevision(store.d1, {
    scope: orgA,
    expectedHeadId: r2,
    revision: { origin: 'default-copy' },
    actorId: 'actor-1',
    definitions: v2,
  })
  expect(copy).toMatchObject({
    ok: true,
    revision: { origin: 'default-copy', defaultVersion: 'v2' },
  })
  if (!copy.ok) throw new Error('step 9')
  const r3 = copy.revision.id
  const r3Trial = scriptedInference([valid()])
  expect(
    await tryRevision(store, { scope: orgA, revisionId: r3, ai: r3Trial, definitions: v2 }),
  ).toMatchObject({ outcome: 'succeeded' })
  expect(r3Trial.calls[0]?.inputs.messages[0]?.content).toBe('marker-default-v2\nmarker-input')
  expect(await activate(store, orgA, r3, 3)).toEqual({ ok: true, revisionId: r3, version: 4 })
  expect(await selectionOf(store, orgA)).toEqual({ version: 4, active: r3 })

  // Admitted work kept its content through the edits, switches, rollback and default change.
  expect(await resolve(store, orgA, 'job-1')).toMatchObject({
    content: 'marker-default-summary-v1',
  })
  for (const job of ['job-2', 'job-3'])
    expect(await resolve(store, orgA, job)).toEqual({
      ok: true,
      pin: { source: 'revision', revisionId: r1 },
      content: 'marker-r1',
    })
  expect(await readInstructionRevision(store.d1, { scope: orgA, revisionId: r3 })).toMatchObject({
    revision: { content: 'marker-default-v2' },
  })
  noMarker(trialRows(store), rows(store, 'selections'), rows(store, 'pins'))
  expect(logs.join('\n')).not.toContain('marker-')

  // Each later step starts from a copy of this store, on a new UTC day.
  return () => {
    vi.setSystemTime(newDay)
    return { store: copyStore(store), r1, r2, r3, step5: step5.trialId }
  }
}
