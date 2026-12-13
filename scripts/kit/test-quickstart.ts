import assert from 'node:assert/strict'
import { assertQuickstart, descendantGroups } from './lib/quickstart-contract'

const readme = [
  '## Local onboarding',
  '```bash',
  'bun install',
  'cp apps/example-api/.dev.vars.example apps/example-api/.dev.vars',
  'bun run db:migrate',
  'bun run db:seed',
  'bun run dev',
  '```',
].join('\n')
assert.doesNotThrow(() => assertQuickstart(readme))
assert.doesNotThrow(() =>
  assertQuickstart(readme.replace('## Local onboarding', '## Start locally')),
)
assert.throws(() => assertQuickstart(readme.replace('bun run db:seed\n', 'bun run db:broken\n')))
assert.throws(() => assertQuickstart(`${readme}\n\x60\x60\x60bash\nbun run dev\n\x60\x60\x60\n`))
assert.deepEqual(
  descendantGroups('  30  20  30\n  10   1  10\n  20  10  20\n  40   1  40\n', 10),
  new Set([10, 20, 30]),
)
console.log('quickstart contract: 5 passed, 0 failed')
