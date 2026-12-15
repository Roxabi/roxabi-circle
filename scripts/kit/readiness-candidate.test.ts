import assert from 'node:assert/strict'
import { evaluateReadiness, type ReadinessInput, readinessResponse } from './readiness-candidate'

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
  assert.equal(response.status, expected ? 200 : 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { ok: expected })
  return result
}

const healthy = await verdict(
  {
    ...input(),
    checks: [
      { measurement: good, maxAgeMs: 100 },
      { measurement: { ...good, measuredAt: now }, maxAgeMs: 1 },
    ],
  },
  true,
)
assert.deepEqual(healthy.failures, [])

for (const [measurement, reason] of [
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
  [{}, 'invalid'],
  ['bad', 'invalid'],
  [[], 'invalid'],
] as const) {
  assert.deepEqual((await verdict(input(measurement), false)).failures, [{ check: 0, reason }])
}

for (const maxAgeMs of [0, -1, Infinity, Number.NaN]) {
  assert.deepEqual((await verdict(input(good, maxAgeMs), false)).failures, [
    { check: 0, reason: 'invalid-max-age' },
  ])
}
for (const value of [
  { ...input(), version: '' },
  { ...input(), version: null },
  { ...input(), now: Infinity },
  { ...input(), now: -1 },
]) {
  assert.deepEqual((await verdict(value, false)).failures, [
    { check: null, reason: 'invalid-context' },
  ])
}
for (const checks of [
  [],
  Array.from({ length: 65 }, () => ({ measurement: good, maxAgeMs: 100 })),
]) {
  assert.deepEqual((await verdict({ ...input(), checks }, false)).failures, [
    { check: null, reason: 'invalid-checks' },
  ])
}
await verdict(
  { ...input(), checks: Array.from({ length: 64 }, () => ({ measurement: good, maxAgeMs: 100 })) },
  true,
)

const readFailure = await verdict(
  {
    ...input(),
    checks: [
      { measurement: null, maxAgeMs: 100, readError: true },
      { measurement: null, maxAgeMs: 100 },
    ],
  },
  false,
)
assert.deepEqual(readFailure.failures, [
  { check: 0, reason: 'read-error' },
  { check: 1, reason: 'missing' },
])

const failures = await verdict(
  {
    ...input(),
    checks: [
      { measurement: { ...good, ok: false, privateDetail: 'sensitive' }, maxAgeMs: 100 },
      { measurement: null, maxAgeMs: 100 },
    ],
  },
  false,
)
assert.deepEqual(failures.failures, [
  { check: 0, reason: 'failed' },
  { check: 1, reason: 'missing' },
])
console.log('readiness candidate contract passed')
