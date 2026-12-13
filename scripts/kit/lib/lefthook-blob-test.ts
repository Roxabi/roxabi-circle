import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gateFlags } from './hook-runtime.ts'

export function testBlobRace(root: string, dir: string, env: NodeJS.ProcessEnv): void {
  mkdirSync(join(dir, 'config/kit'), { recursive: true })
  mkdirSync(join(dir, 'scripts/kit/lib'), { recursive: true })
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true })
  symlinkSync(join(root, 'node_modules/.bin/biome'), join(dir, 'node_modules/.bin/biome'))
  for (const file of [
    'biome.json',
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
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trimEnd()
  git('init', '-q', '--template=')
  git('config', 'user.email', 'kit@example.com')
  git('config', 'user.name', 'kit')
  writeFileSync(join(dir, 'race.json'), '{ "value": 0 }\n')
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`)
  writeFileSync(join(dir, 'mixed.txt'), `${lines.join('\n')}\n`)
  writeFileSync(join(dir, 'gone.txt'), 'gone\n')
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n')
  git('add', '.gitignore', 'biome.json', 'race.json', 'mixed.txt', 'gone.txt')
  git('commit', '-q', '-m', 'init')
  writeFileSync(join(dir, 'race.json'), '{ "value": 1 }\n')
  git('add', 'race.json')
  lines[1] = 'staged edit'
  writeFileSync(join(dir, 'mixed.txt'), `${lines.join('\n')}\n`)
  git('add', 'mixed.txt')
  const stagedMixed = git('show', ':mixed.txt')
  lines[18] = 'unstaged edit'
  const worktreeMixed = `${lines.join('\n')}\n`
  writeFileSync(join(dir, 'mixed.txt'), worktreeMixed)
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255])
  writeFileSync(join(dir, 'image.png'), png)
  git('add', 'image.png')
  git('rm', '-q', 'gone.txt')
  const args = [...gateFlags(dir), join(dir, 'scripts/kit/lefthook-pre-commit.ts')]
  const run = () => spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' })
  const tree = git('write-tree')
  const originalIndex = readFileSync(join(dir, '.git/index'))
  const success = run()
  assert.equal(success.status, 0, success.stdout + success.stderr)
  assert.deepEqual(readFileSync(join(dir, '.git/index')), originalIndex)
  assert.equal(git('write-tree'), tree)
  assert.equal(git('show', ':mixed.txt'), stagedMixed)
  assert.equal(readFileSync(join(dir, 'mixed.txt'), 'utf8'), worktreeMixed)
  assert.deepEqual(readFileSync(join(dir, 'image.png')), png)
  assert.match(git('diff', '--cached', '--name-status'), /D\tgone.txt/)
  writeFileSync(join(dir, 'race.json'), '{"value":1}\n')
  git('add', 'race.json')
  const badTree = git('write-tree')
  const badIndex = readFileSync(join(dir, '.git/index'))
  const bad = run()
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /bunx biome check --write --/)
  assert.deepEqual(readFileSync(join(dir, '.git/index')), badIndex)
  assert.equal(git('write-tree'), badTree)
  assert.equal(readFileSync(join(dir, 'race.json'), 'utf8'), '{"value":1}\n')
  assert.equal(readFileSync(join(dir, 'mixed.txt'), 'utf8'), worktreeMixed)
  writeFileSync(join(dir, 'race.json'), '{ "value": 1 }\n')
  git('add', 'race.json')
  const invalidLint = 'const value: any = 1\nconsole.log(value)\n'
  writeFileSync(join(dir, 'lint.ts'), invalidLint)
  git('add', 'lint.ts')
  const lintTree = git('write-tree')
  const lint = run()
  assert.notEqual(lint.status, 0)
  assert.match(lint.stdout + lint.stderr, /noExplicitAny/)
  assert.equal(git('write-tree'), lintTree)
  assert.equal(readFileSync(join(dir, 'lint.ts'), 'utf8'), invalidLint)
}
