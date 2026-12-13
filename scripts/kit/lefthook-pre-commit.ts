import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gateFlags, run, statusOf } from './lib/hook-runtime.ts'
import { materializeStaged, syncFormatted } from './lib/lefthook-snapshot.ts'

const root = resolve(import.meta.dirname, '../..')
const scratch = mkdtempSync(join(tmpdir(), 'kit-pre-commit-'))
const index = join(scratch, 'index')
const snapshot = join(scratch, 'tree')
const hookEnv = { ...process.env, PWD: root }
const git = (args: string[], env: NodeJS.ProcessEnv = hookEnv) =>
  spawnSync('git', args, {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: Infinity,
  })
const start = git(['write-tree'])
if (statusOf(start)) process.exit(statusOf(start))
const startTree = start.stdout.toString('ascii').trim()
const temporary = { ...hookEnv, GIT_INDEX_FILE: index }
const initial = git(['read-tree', startTree], temporary)
if (statusOf(initial)) process.exit(statusOf(initial))
const gitDir = git(['rev-parse', '--absolute-git-dir'])
if (statusOf(gitDir)) process.exit(statusOf(gitDir))
const gitLink = join(scratch, 'git-dir')
symlinkSync(gitDir.stdout.subarray(0, gitDir.stdout.length - 1), gitLink)
const gate = (name: string, env: NodeJS.ProcessEnv, args: string[] = []) =>
  run('bun', [...gateFlags(root), `scripts/kit/${name}.ts`, ...args], { cwd: root, env })
const env: NodeJS.ProcessEnv = {
  ...temporary,
  GIT_DIR: gitLink,
  GIT_WORK_TREE: snapshot,
  QG_FILE_MODE: 'staged',
}
for (const name of [
  'QG_FILE_EXEMPTIONS',
  'QG_FILE_MAX',
  'QG_FILE_ROOTS',
  'QG_FILE_PRODUCT_EXEMPTIONS',
])
  delete env[name]
delete env.BUN_OPTIONS
for (const name of Object.keys(env)) if (name.startsWith('BUN_CONFIG_')) delete env[name]

async function checkGate(
  command: string,
  args: string[],
  childEnv: NodeJS.ProcessEnv,
): Promise<number> {
  try {
    return await Bun.spawn([command, ...args], {
      cwd: root,
      env: childEnv,
      stdin: 'inherit',
      stdout: 'inherit',
      stderr: 'inherit',
    }).exited
  } catch (error) {
    if (!(error instanceof Error)) throw error
    return statusOf({ status: null, signal: null, error })
  }
}

let brokenPipe = false
const signals = ['SIGHUP', 'SIGINT', 'SIGTERM', 'SIGQUIT', 'SIGPIPE'] as const
const handlers = signals.map((signal) => {
  const handler = () => {
    if (signal === 'SIGQUIT') return
    if (signal === 'SIGPIPE') {
      brokenPipe = true
      return
    }
    removeHandlers()
    rmSync(scratch, { recursive: true, force: true })
    process.kill(process.pid, signal)
  }
  process.on(signal, handler)
  return [signal, handler] as const
})
function removeHandlers(): void {
  for (const [signal, handler] of handlers) process.off(signal, handler)
}
function changed(): number {
  console.error('index changed during pre-commit; review and commit again')
  return 1
}
try {
  let check = gate('lefthook-biome-staged', temporary)
  const expected = check ? undefined : git(['write-tree'], temporary)
  if (expected && statusOf(expected)) check = statusOf(expected)
  if (!check) {
    mkdirSync(snapshot)
    const checkout = git(['checkout-index', '--all', `--prefix=${snapshot}/`], temporary)
    check = statusOf(checkout) || materializeStaged(root, snapshot, temporary)
  }
  if (!check)
    check = await checkGate('bun', [...gateFlags(root), 'scripts/kit/check_file_length.ts'], env)
  if (!(check || brokenPipe)) {
    check = await checkGate(
      'bun',
      [...gateFlags(root), 'scripts/kit/trufflehog-check.ts', '--staged-root', snapshot],
      temporary,
    )
  }
  if (!(check || brokenPipe) && expected) {
    const current = git(['write-tree'])
    check = statusOf(current) || (current.stdout.equals(start.stdout) ? 0 : changed())
    if (!check) {
      const patch = git(['diff', '--cached', '--binary', startTree], temporary)
      check = statusOf(patch)
      if (!check && patch.stdout.length) {
        check = statusOf(
          spawnSync('git', ['apply', '--cached', '--binary', '-'], {
            cwd: root,
            env: hookEnv,
            input: patch.stdout,
            stdio: ['pipe', 'inherit', 'inherit'],
          }),
        )
      }
      if (!check) {
        const final = git(['write-tree'])
        check = statusOf(final) || (final.stdout.equals(expected.stdout) ? 0 : changed())
      }
      if (!check) {
        syncFormatted(root, startTree, expected.stdout.toString('ascii').trim())
        const final = git(['write-tree'])
        check = statusOf(final) || (final.stdout.equals(expected.stdout) ? 0 : changed())
      }
    }
  }
  process.exitCode = brokenPipe ? 141 : check
} finally {
  removeHandlers()
  rmSync(scratch, { recursive: true, force: true })
}
