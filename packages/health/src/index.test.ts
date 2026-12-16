import { expect, test } from 'vitest'
import { evaluateReadiness, type ReadinessInput, readinessResponse } from './index'

const now = 1_000_000
const good = { version: 'v1', measuredAt: now - 99, ok: true }
const input = (measurement: unknown = good, maxAgeMs = 100): ReadinessInput => ({
  version: 'v1',
  now,
  checks: [{ measurement, maxAgeMs }],
})

async function verdict(data: ReadinessInput, expected: boolean) {
  const result = evaluateReadiness(data)
  const response = readinessResponse(result)
  expect(response.status).toBe(expected ? 200 : 503)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(await response.json()).toStrictEqual({ ok: expected })
  return result.failures
}

test('all required observations must be fresh for the serving version', async () => {
  const checks = [
    { measurement: good, maxAgeMs: 100 },
    { measurement: { ...good, measuredAt: now }, maxAgeMs: 1 },
  ]
  expect(await verdict({ ...input(), checks }, true)).toEqual([])
  checks[1].measurement.measuredAt--
  expect(await verdict({ ...input(), checks }, false)).toEqual([{ check: 1, reason: 'stale' }])
})

test.each([
  [null, 'missing'],
  [{ ...good, ok: false }, 'failed'],
  [{ ...good, version: 'v0' }, 'version'],
  [{ ...good, measuredAt: now - 100 }, 'stale'],
  [{ ...good, measuredAt: now - 101 }, 'stale'],
  [{ ...good, measuredAt: now + 1 }, 'future'],
  [{ ...good, ok: 'true' }, 'invalid'],
  [{ ...good, measuredAt: Number.NaN }, 'invalid'],
  [{ ...good, measuredAt: Infinity }, 'invalid'],
  [{ ...good, measuredAt: -1 }, 'invalid'],
  [{ ...good, version: '' }, 'invalid'],
  [{ ...good, version: null }, 'invalid'],
  [{ ...good, measuredAt: '1000' }, 'invalid'],
  [{}, 'invalid'],
  ['bad', 'invalid'],
  [[], 'invalid'],
] as const)('rejects observation %j (%s)', async (measurement, reason) => {
  expect(await verdict(input(measurement), false)).toEqual([{ check: 0, reason }])
})

test.each([0, -1, Infinity, Number.NaN])('rejects age limit %s', async (maxAge) => {
  expect(await verdict(input(good, maxAge), false)).toEqual([
    { check: 0, reason: 'invalid-max-age' },
  ])
})

test.each([{ version: '' }, { version: null }, { now: Infinity }, { now: -1 }])(
  'rejects invalid serving context %j',
  async (bad) => {
    expect(await verdict({ ...input(), ...bad }, false)).toEqual([
      { check: null, reason: 'invalid-context' },
    ])
  },
)

test('requires 1 to 64 actual observations', async () => {
  const checks = Array.from({ length: 64 }, () => ({ measurement: good, maxAgeMs: 100 }))
  expect(await verdict({ ...input(), checks }, true)).toEqual([])
  for (const invalid of [[], [...checks, ...input().checks]]) {
    expect(await verdict({ ...input(), checks: invalid }, false)).toEqual([
      { check: null, reason: 'invalid-checks' },
    ])
  }
  expect(await verdict({ ...input(), checks: Array(1) }, false)).toEqual([
    { check: 0, reason: 'invalid-max-age' },
  ])
})

test('read errors and individual failures stay private, even with multiple failed checks', async () => {
  const checks = [
    { measurement: good, maxAgeMs: 100, readError: true },
    { measurement: null, maxAgeMs: 100 },
    { measurement: { ...good, ok: false, privateDetail: 'sensitive' }, maxAgeMs: 100 },
  ]
  expect(await verdict({ ...input(), checks }, false)).toEqual([
    { check: 0, reason: 'read-error' },
    { check: 1, reason: 'missing' },
    { check: 2, reason: 'failed' },
  ])
})
