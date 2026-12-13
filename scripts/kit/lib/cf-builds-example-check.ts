import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CfResult } from './cf-builds-fixture'

export function checkExampleConfig(
  root: string,
  test: (name: string, check: () => void) => void,
  result: CfResult,
  branchLog: string,
  calls: (...expected: string[]) => void,
): void {
  test('Example API environments keep public signup disabled', () => {
    const config = Bun.TOML.parse(
      readFileSync(join(root, 'apps/example-api/wrangler.toml'), 'utf8'),
    ) as {
      vars?: Record<string, unknown>
      env?: Record<string, { vars?: Record<string, unknown> }>
    }
    assert.ok(config.env?.production, 'production environment must exist')
    for (const vars of [config.vars, ...Object.values(config.env ?? {}).map((env) => env.vars)]) {
      assert.notEqual(
        String(vars?.ALLOW_PUBLIC_SIGNUP ?? '')
          .trim()
          .toLowerCase(),
        'true',
      )
    }
  })
  test('Pages refuses a missing API URL before installing or building', () => {
    assert.equal(result.code, 1)
    assert.ok(result.stderr.includes('VITE_API_URL is required'), result.stderr)
    assert.equal(result.stdout, branchLog)
    calls()
  })
}
