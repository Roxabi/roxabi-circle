import { isUtf8 } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { rawRecords, stagedDiff } from './lib/checkout-ls-files.ts'
import { quoteGitPath } from './lib/git-path-quote.ts'
import { statusOf } from './lib/hook-runtime.ts'

const snapshot = process.argv[2]
if (!snapshot) throw new Error('lefthook-biome-staged: missing snapshot path')
const staged = stagedDiff('ignore')
const status = statusOf(staged)
if (status) process.exit(status)
const files: string[] = []
for (const raw of rawRecords(staged.stdout)) {
  if (!isUtf8(raw)) {
    console.error(
      `lefthook-biome-staged: cannot check ${quoteGitPath(raw)} because its path is not valid UTF-8. Rename the file before committing.`,
    )
    process.exit(1)
  }
  files.push(raw.toString('utf8'))
}
if (files.length) {
  const biome = resolve(import.meta.dirname, '../../node_modules/.bin/biome')
  const result = spawnSync(
    biome,
    ['check', '--no-errors-on-unmatched', '--files-ignore-unknown=true', '--', ...files],
    {
      cwd: snapshot,
      env: process.env,
      stdio: 'inherit',
    },
  )
  process.exitCode = statusOf(result)
  if (process.exitCode) {
    const quoted = files.map((file) => `'${file.replaceAll("'", "'\\''")}'`).join(' ')
    console.error(
      `lefthook-biome-staged: fix the reported paths, then stage the fixes. For formatting and safe fixes, run:\n  bunx biome check --write -- ${quoted}`,
    )
  }
}
