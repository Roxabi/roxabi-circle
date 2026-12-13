import { isUtf8 } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { rawRecords, stagedDiff } from './lib/checkout-ls-files.ts'
import { quoteGitPath } from './lib/git-path-quote.ts'
import { statusOf } from './lib/hook-runtime.ts'

const staged = stagedDiff('ignore')
const status = statusOf(staged)
if (status) process.exit(status)
for (const raw of rawRecords(staged.stdout)) {
  if (!isUtf8(raw)) {
    console.error(
      `lefthook-biome-staged: cannot format ${quoteGitPath(raw)} because its path is not valid UTF-8. Rename the file before committing.`,
    )
    process.exit(1)
  }
}
for (const raw of rawRecords(staged.stdout)) {
  const path = raw.toString('utf8')
  const entry = spawnSync('git', ['--literal-pathspecs', 'ls-files', '--stage', '-z', '--', path], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  if (statusOf(entry)) process.exit(statusOf(entry))
  const match = /^(100[0-7]{3}) ([0-9a-f]+) 0\t/.exec(entry.stdout.toString('utf8'))
  if (!match) continue
  const blob = spawnSync('git', ['cat-file', 'blob', match[2]], {
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: Infinity,
  })
  if (statusOf(blob)) process.exit(statusOf(blob))
  const formatted = spawnSync(
    'bunx',
    [
      'biome',
      'check',
      '--write',
      '--no-errors-on-unmatched',
      '--files-ignore-unknown=true',
      `--stdin-file-path=${path}`,
    ],
    { input: blob.stdout, stdio: ['pipe', 'pipe', 'inherit'], maxBuffer: Infinity },
  )
  if (statusOf(formatted)) process.exit(statusOf(formatted))
  if (formatted.stdout.equals(blob.stdout)) continue
  const hash = spawnSync('git', ['hash-object', '-w', '--stdin'], {
    input: formatted.stdout,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  if (statusOf(hash)) process.exit(statusOf(hash))
  const updated = spawnSync(
    'git',
    ['update-index', '--cacheinfo', match[1], hash.stdout.toString('ascii').trim(), path],
    { stdio: 'inherit' },
  )
  if (statusOf(updated)) process.exit(statusOf(updated))
}
