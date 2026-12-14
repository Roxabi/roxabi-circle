import { join } from 'node:path'
import {
  missingEvidence,
  type ReceiptIdentity,
  readReceipt,
  validateIdentity,
  validateResults,
} from './lib/root-gate-receipt'

type Group = 'core' | 'coverage'

function fail(message: string): never {
  throw new Error(message)
}

export function selection(tasks: string[], group: Group) {
  return tasks.filter((task) => (task === 'test:coverage') === (group === 'coverage'))
}

export function validateReceipt(
  receipt: Record<string, unknown>,
  group: Group,
  tasks: string[],
  expected: ReceiptIdentity,
) {
  if (receipt.version !== 1 || receipt.group !== group || receipt.complete !== true)
    fail('invalid receipt status or group')
  validateIdentity(receipt, expected, 'receipt identity')
  validateResults(receipt, selection(tasks, group), 'receipt')
}

export function coverageReceiptName(workspace: string): string {
  if (!/^(apps|packages)\/[A-Za-z0-9._-]+$/.test(workspace) || /\/\.{1,2}$/.test(workspace))
    fail('invalid coverage shard')
  return `root-coverage-${workspace.replace('/', '__')}.json`
}

export type CoverageSelection = {
  workspaces: string[]
  partitions: Map<string, number>
  pr: boolean
}

/**
 * A job that a partial rerun leaves out keeps its success, but its receipt keeps the earlier
 * attempt's name. At a later attempt, a producer that succeeded without a receipt in this
 * attempt's downloads is such a job, whichever other producer failed
 * (go-silex/unkillable-kit#527). The caller has checked that Core succeeded.
 */
export function refuseCarriedProducers(
  entries: string[],
  { workspaces, partitions }: CoverageSelection,
  coverageResult: string,
  partsResult: string,
  runAttempt: string,
) {
  if (runAttempt === '1') return
  const missing = [
    ...(entries.includes('root-core.json') ? [] : ['Core']),
    ...workspaces.filter(
      (workspace) =>
        (partitions.has(workspace) ? partsResult : coverageResult) === 'success' &&
        !entries.includes(coverageReceiptName(workspace)),
    ),
  ]
  if (missing.length)
    fail(
      missingEvidence(
        `receipts missing for producers that succeeded: ${missing.join(', ')}`,
        runAttempt,
      ),
    )
}

export function joinShards(
  dir: string,
  entries: string[],
  shards: string[],
  tasks: string[],
  expected: ReceiptIdentity,
  { workspaces, partitions }: CoverageSelection,
) {
  if (!entries.includes('root-core.json') || entries.length !== shards.length + 1) {
    fail('expected Core plus one receipt per selected coverage workspace')
  }
  validateReceipt(readReceipt(join(dir, 'root-core.json'), 'core receipt'), 'core', tasks, expected)
  const missing = new Set(workspaces)
  for (const file of shards) {
    const receipt = readReceipt(join(dir, file), 'coverage shard')
    const workspace = receipt.shard
    if (typeof workspace !== 'string' || coverageReceiptName(workspace) !== file)
      fail('malformed coverage shard')
    if (!missing.delete(workspace))
      fail(`coverage receipt does not match the selected workspace bar: ${workspace}`)
    const partition = receipt.partition as { count?: unknown; blobs?: unknown } | undefined
    const count = partitions.get(workspace)
    if (
      count === undefined
        ? 'partition' in receipt
        : partition?.count !== count ||
          !Array.isArray(partition?.blobs) ||
          partition.blobs.length !== count ||
          !partition.blobs.every(
            (item: unknown) => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item),
          )
    )
      fail('coverage receipt partition mode mismatch')
    validateReceipt(receipt, 'coverage', tasks, expected)
  }
  if (missing.size) {
    fail(`coverage receipts missing from the selected workspace bar: ${[...missing].join(', ')}`)
  }
}
