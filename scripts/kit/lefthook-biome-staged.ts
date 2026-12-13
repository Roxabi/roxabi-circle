import { isUtf8 } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { rawRecords } from './lib/checkout-ls-files.ts'
import { quoteGitPath } from './lib/git-path-quote.ts'
import { run, statusOf } from './lib/hook-runtime.ts'

const indexPath = spawnSync('git', ['rev-parse', '--git-path', 'index'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
})
const indexStatus = statusOf(indexPath)
if (indexStatus) process.exit(indexStatus)
const scratch = mkdtempSync(join(tmpdir(), 'kit-hook-index-'))
try {
  const index = join(scratch, 'index')
  copyFileSync(resolve(indexPath.stdout.trimEnd()), index)
  const env = { ...process.env, GIT_INDEX_FILE: index }
  const git = (args: string[]) =>
    spawnSync('git', args, { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const staged = git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'])
  const status = statusOf(staged)
  if (status) process.exitCode = status
  else if (!isUtf8(staged.stdout)) {
    for (const path of rawRecords(staged.stdout)) {
      if (!isUtf8(path)) {
        console.error(
          `lefthook-biome-staged: cannot restage ${quoteGitPath(path)} because its path is not valid UTF-8. Rename the file before committing.`,
        )
        process.exitCode = 1
        break
      }
    }
  } else {
    const complete = staged.stdout.subarray(0, staged.stdout.lastIndexOf(0) + 1)
    const files = Array.from(rawRecords(complete), (path) => path.toString('utf8'))
    if (files.length > 0) {
      const unstaged = run('git', ['--literal-pathspecs', 'diff', '--quiet', '--', ...files], {
        env,
      })
      if (unstaged) {
        if (unstaged === 1)
          console.error(
            'lefthook-biome-staged: staged paths have unstaged changes; stage or stash them before committing.',
          )
        process.exitCode = unstaged
      } else {
        const tree = git(['write-tree'])
        const treeStatus = statusOf(tree)
        if (treeStatus) process.exitCode = treeStatus
        else {
          const formatted = run('bunx', [
            'biome',
            'check',
            '--write',
            '--no-errors-on-unmatched',
            '--files-ignore-unknown=true',
            '--',
            ...files,
          ])
          const added =
            formatted || run('git', ['--literal-pathspecs', 'add', '-u', '--', ...files], { env })
          if (added) process.exitCode = added
          else {
            const patch = git(['diff', '--cached', '--binary', tree.stdout.toString('utf8').trim()])
            const patchStatus = statusOf(patch)
            if (patchStatus) process.exitCode = patchStatus
            else if (patch.stdout.length) {
              process.exitCode = statusOf(
                spawnSync('git', ['apply', '--cached', '--binary', '-'], {
                  input: patch.stdout,
                  stdio: ['pipe', 'inherit', 'inherit'],
                }),
              )
            }
          }
        }
      }
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
