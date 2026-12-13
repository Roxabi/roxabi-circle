import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rawRecords } from './checkout-ls-files.ts'
import { statusOf } from './hook-runtime.ts'

export function materializeStaged(root: string, snapshot: string, env: NodeJS.ProcessEnv): number {
  const paths = spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: Infinity,
  })
  if (statusOf(paths)) return statusOf(paths)
  for (const raw of rawRecords(paths.stdout)) {
    const path = raw.toString('utf8')
    const destination = join(snapshot, path)
    const stat = lstatSync(destination, { throwIfNoEntry: false })
    if (!(stat && (stat.isFile() || stat.isSymbolicLink()))) continue
    const blob = spawnSync('git', ['show', `:${path}`], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: Infinity,
    })
    if (statusOf(blob)) return statusOf(blob)
    rmSync(destination)
    writeFileSync(destination, blob.stdout)
  }
  return 0
}

export function syncFormatted(root: string, before: string, after: string): void {
  const paths = spawnSync('git', ['diff', '--name-only', '-z', before, after], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: Infinity,
  })
  if (statusOf(paths)) throw new Error('cannot identify formatted paths')
  for (const raw of rawRecords(paths.stdout)) {
    const path = raw.toString('utf8')
    const destination = join(root, path)
    const stat = lstatSync(destination, { throwIfNoEntry: false })
    if (!stat?.isFile()) continue
    const oldBlob = spawnSync('git', ['show', `${before}:${path}`], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: Infinity,
    })
    const newBlob = spawnSync('git', ['show', `${after}:${path}`], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: Infinity,
    })
    if (oldBlob.status !== 0 || newBlob.status !== 0) continue
    if (readFileSync(destination).equals(oldBlob.stdout)) writeFileSync(destination, newBlob.stdout)
  }
}
