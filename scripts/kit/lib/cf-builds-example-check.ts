import assert from 'node:assert/strict'
import type { CfResult } from './cf-builds-fixture'

export function checkExampleConfig(
  test: (name: string, check: () => void) => void,
  result: CfResult,
  branchLog: string,
  calls: (...expected: string[]) => void,
): void {
  test('Pages refuses a missing API URL before installing or building', () => {
    assert.equal(result.code, 1)
    assert.ok(result.stderr.includes('VITE_API_URL is required'), result.stderr)
    assert.equal(result.stdout, branchLog)
    calls()
  })
}
