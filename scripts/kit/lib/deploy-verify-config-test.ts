import { strict as assert } from 'node:assert'

type Run = {
  code: number
  stdout: string
  stderr: string
  outputs: string
  alert: string | null
  calls: string
}
type Check = (name: string, body: () => void | Promise<void>) => Promise<void>
type RunCli = (config: unknown, env?: Record<string, string>) => Run

const root = '1'.repeat(40)
const configTree = '2'.repeat(40)
const productTree = '3'.repeat(40)
const blob = '4'.repeat(40)
const tree = (sha: string, entries: unknown[], truncated = false) =>
  JSON.stringify({ sha, tree: entries, truncated })
const entry = (path: string, sha: string, type: string, mode: string, size?: number) => ({
  path,
  sha,
  type,
  mode,
  size,
})

export function configFixture(config: unknown, deploySha: string): Record<string, string> {
  const content = Buffer.from(typeof config === 'string' ? config : JSON.stringify(config ?? null))
  return {
    STUB_COMMIT: JSON.stringify({ sha: deploySha, tree: { sha: root } }),
    STUB_ROOT: tree(
      root,
      config === undefined ? [] : [entry('config', configTree, 'tree', '040000')],
    ),
    STUB_CONFIG_TREE: tree(configTree, [entry('product', productTree, 'tree', '040000')]),
    STUB_PRODUCT_TREE: tree(productTree, [
      entry('deploy-verify.json', blob, 'blob', '100644', content.length),
    ]),
    STUB_BLOB: JSON.stringify({
      sha: blob,
      size: content.length,
      encoding: 'base64',
      content: `${
        content
          .toString('base64')
          .match(/.{1,60}/g)
          ?.join('\n') ?? ''
      }\n`,
    }),
  }
}

export async function verifyConfigCliCases(
  check: Check,
  runCli: RunCli,
  health: (url: string, answer: { status?: number; body?: unknown; exit?: number }) => void,
  { SHA, NEXT, API, WEB }: { SHA: string; NEXT: string; API: string; WEB: string },
): Promise<void> {
  const config = { targets: { main: [API] } }
  const prefix = 'repos/example/product/git'

  await check('CLI: only absent entries in complete trees mean no config', () => {
    const absent: Array<Record<string, string>> = [
      { STUB_ROOT: tree(root, []) },
      { STUB_CONFIG_TREE: tree(configTree, []) },
      { STUB_PRODUCT_TREE: tree(productTree, []) },
    ]
    for (const env of absent) {
      const r = runCli(config, env)
      assert.equal(r.code, 0, r.stderr)
      assert.equal(r.outputs, 'verdict=no-config\nalert=false\n')
      assert.doesNotMatch(r.calls, /curl |actions\/|activity\?/)
      assert.equal(r.alert, null)
    }
  })

  await check('CLI: unreadable or malformed Git objects refuse without effects', () => {
    const invalid: Array<Record<string, string>> = [
      ...[
        `${prefix}/commits/${SHA}`,
        `${prefix}/trees/${root}`,
        `${prefix}/trees/${configTree}`,
        `${prefix}/trees/${productTree}`,
        `${prefix}/blobs/${blob}`,
      ].map((path) => ({ STUB_FAIL: path })),
      { STUB_FAIL: `${prefix}/trees/${root}`, STUB_FAIL_STATUS: '502' },
      { STUB_COMMIT: '{}' },
      { STUB_COMMIT: 'not json' },
      { STUB_ROOT: tree(root, [], true) },
      { STUB_ROOT: tree(root, [{}]) },
      { STUB_CONFIG_TREE: '{}' },
      { STUB_ROOT: tree(root, [entry('config', configTree, 'blob', '120000')]) },
      { STUB_CONFIG_TREE: tree(configTree, [entry('product', productTree, 'blob', '100644')]) },
      {
        STUB_PRODUCT_TREE: tree(productTree, [
          entry('deploy-verify.json', blob, 'blob', '120000', 1),
        ]),
      },
      {
        STUB_PRODUCT_TREE: tree(productTree, [entry('deploy-verify.json', blob, 'tree', '040000')]),
      },
      {
        STUB_PRODUCT_TREE: tree(productTree, [
          entry('deploy-verify.json', blob, 'blob', '100644', 65537),
        ]),
      },
      {
        STUB_PRODUCT_TREE: tree(productTree, [
          entry('deploy-verify.json', blob, 'blob', '100644', 1),
        ]),
        STUB_BLOB: JSON.stringify({ sha: blob, size: 1, encoding: 'base64', content: '/w==' }),
      },
      { STUB_BLOB: JSON.stringify({ sha: blob, size: 1, encoding: 'base64', content: '!!!' }) },
      { STUB_BLOB: '{}' },
    ]
    for (const env of invalid) {
      const r = runCli(config, env)
      assert.equal(r.code, 1, JSON.stringify(env))
      assert.match(r.stderr, /REFUSED/)
      assert.equal(r.outputs, '')
      assert.equal(r.alert, null)
      assert.doesNotMatch(r.calls, /curl |actions\/|activity\?/)
    }
  })

  await check(
    'CLI: deployed branch config wins in both version-skew directions, pinned SHA is compare-only',
    () => {
      health(API, { body: { versionTag: NEXT } })
      health(WEB, { body: { versionTag: NEXT } })
      for (const [branch, deploySha, url, timeoutMinutes] of [
        ['main', SHA, API, 7],
        ['staging', 'b'.repeat(40), WEB, undefined],
      ] as const) {
        const deployed = {
          ...(timeoutMinutes === undefined ? {} : { timeoutMinutes }),
          targets: { [branch]: [url] },
        }
        const local = {
          ...(timeoutMinutes === undefined ? { timeoutMinutes: 7 } : {}),
          targets: { [branch]: [url === API ? WEB : API] },
        }
        const r = runCli(deployed, {
          SOURCE_BRANCH: branch,
          DEPLOY_SHA: deploySha,
          EXPECTED_SHA: NEXT,
          STUB_LOCAL_CONFIG: JSON.stringify(local),
        })
        assert.equal(r.code, 0, r.stderr)
        assert.equal(r.outputs, 'verdict=served\nalert=false\n')
        assert.match(r.stdout, new RegExp(`${timeoutMinutes ?? 20} min from now`))
        assert.ok(r.calls.includes(`api ${prefix}/commits/${deploySha}\n`))
        assert.ok(!r.calls.includes(`${prefix}/commits/${NEXT}`))
        assert.ok(r.calls.includes(`--url ${url}\n`))
        assert.ok(!r.calls.includes(`--url ${url === API ? WEB : API}\n`))
      }
    },
  )
}
