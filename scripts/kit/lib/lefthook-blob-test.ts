import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateFlags } from './hook-runtime.ts'

export function testBlobRace(root: string, dir: string, baseEnv: NodeJS.ProcessEnv): void {
  mkdirSync(join(dir, 'config/kit'), { recursive: true })
  mkdirSync(join(dir, 'scripts/kit/lib'), { recursive: true })
  mkdirSync(join(dir, 'bin'))
  for (const file of [
    'config/kit/bunfig.gates.toml',
    'scripts/kit/lefthook-pre-commit.ts',
    'scripts/kit/lefthook-biome-staged.ts',
    'scripts/kit/lib/hook-runtime.ts',
    'scripts/kit/lib/lefthook-snapshot.ts',
    'scripts/kit/lib/checkout-ls-files.ts',
    'scripts/kit/lib/checkout-integrity.ts',
    'scripts/kit/lib/git-path-quote.ts',
  ])
    copyFileSync(join(root, file), join(dir, file))
  writeFileSync(
    join(dir, 'scripts/kit/check_file_length.ts'),
    `
const file = process.env.GIT_WORK_TREE + '/race.json';
if ((await Bun.file(file).text()) !== '{ "value": 1 }\\n') process.exit(44);
`,
  )
  writeFileSync(
    join(dir, 'scripts/kit/trufflehog-check.ts'),
    `
const file = process.argv[process.argv.indexOf('--staged-root') + 1] + '/race.json';
if ((await Bun.file(file).text()) !== '{ "value": 1 }\\n') process.exit(45);
`,
  )
  writeFileSync(
    join(dir, 'bin/bunx'),
    `#!/bin/sh
if [ "\${EDIT_DURING_FORMAT:-}" = yes ]; then printf '{"value":2}\\n' > race.json; fi
shift
exec "$BIOME_TEST_BIN" "$@"
`,
    { mode: 0o755 },
  )
  const env = { ...baseEnv, PATH: `${join(dir, 'bin')}:${baseEnv.PATH}` }
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trimEnd()
  git('init', '-q', '--template=')
  git('config', 'user.email', 'kit@example.com')
  git('config', 'user.name', 'kit')
  writeFileSync(join(dir, 'race.json'), '{"value":0}\n')
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`)
  writeFileSync(join(dir, 'mixed.txt'), `${lines.join('\n')}\n`)
  git('add', 'race.json', 'mixed.txt')
  git('commit', '-q', '-m', 'init')
  writeFileSync(join(dir, 'race.json'), '{"value":1}\n')
  git('add', 'race.json')
  lines[1] = 'staged edit'
  writeFileSync(join(dir, 'mixed.txt'), `${lines.join('\n')}\n`)
  git('add', 'mixed.txt')
  const stagedMixed = git('show', ':mixed.txt')
  lines[18] = 'unstaged edit'
  const worktreeMixed = `${lines.join('\n')}\n`
  writeFileSync(join(dir, 'mixed.txt'), worktreeMixed)
  const args = [...gateFlags(dir), join(dir, 'scripts/kit/lefthook-pre-commit.ts')]
  const result = spawnSync(process.execPath, args, {
    cwd: dir,
    env: { ...env, EDIT_DURING_FORMAT: 'yes' },
    encoding: 'utf8',
  })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(git('show', ':race.json'), '{ "value": 1 }')
  assert.equal(readFileSync(join(dir, 'race.json'), 'utf8'), '{"value":2}\n')
  assert.equal(git('show', ':mixed.txt'), stagedMixed)
  assert.equal(readFileSync(join(dir, 'mixed.txt'), 'utf8'), worktreeMixed)
  writeFileSync(join(dir, 'race.json'), '{"value":1}\n')
  git('add', 'race.json')
  const second = spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' })
  assert.equal(second.status, 0, second.stderr)
  assert.equal(readFileSync(join(dir, 'race.json'), 'utf8'), '{ "value": 1 }\n')
}
