import { lstatSync, readdirSync, readFileSync } from 'node:fs'

export type ReceiptIdentity = {
  repository: string
  checkoutSha: string
  runId: string
  runAttempt: string
  recipeHash: string
  runnerHash: string
}

/**
 * The entries of a downloaded evidence directory. A pattern download that matches no artifact
 * creates no directory: that is an empty inventory. Other read failures keep their cause.
 */
export function downloadedEntries(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
}

/**
 * Each run attempt accepts only its own evidence (go-silex/unkillable-kit#527). Re-running only
 * the failed jobs leaves the jobs that passed with their earlier attempt's evidence, which a later
 * attempt never reuses, so it misses evidence or sees a producer fail. Downloads and results do not
 * show which jobs a later attempt re-ran: its refusal for either cause adds the full-rerun
 * guidance without claiming the attempt was partial. A complete later attempt joins normally.
 */
export function rerunGuidance(refusal: string, runAttempt: string): string {
  if (runAttempt === '1') return refusal
  return `${refusal}. Attempt ${runAttempt} accepts only its own evidence, never an earlier attempt's, so a rerun of only the failed jobs cannot pass: if it was one, use "Re-run all jobs" on the same SHA (gh run rerun without --failed)`
}

/** Refuses a download whose entries are not exactly the expected ones, in any order. */
export function requireInventory(
  dir: string,
  expected: string[],
  refusal: string,
  runAttempt: string,
) {
  const entries = downloadedEntries(dir)
  if (JSON.stringify(entries.sort()) === JSON.stringify([...expected].sort())) return
  throw new Error(
    expected.every((name) => entries.includes(name)) ? refusal : rerunGuidance(refusal, runAttempt),
  )
}

export function readReceipt(path: string, label: string): Record<string, unknown> {
  if (!lstatSync(path).isFile()) throw new Error(`${label} must be a regular file`)
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`malformed ${label}`)
  return value as Record<string, unknown>
}

export function validateIdentity(
  receipt: Record<string, unknown>,
  expected: object,
  label: string,
) {
  for (const [key, value] of Object.entries(expected))
    if (receipt[key] !== value) throw new Error(`${label} mismatch: ${key}`)
}

export function validateResults(
  receipt: Record<string, unknown>,
  selected: string[],
  label: string,
) {
  if (
    !Array.isArray(receipt.tasks) ||
    JSON.stringify(receipt.tasks) !== JSON.stringify(selected) ||
    !Array.isArray(receipt.results) ||
    receipt.results.length !== selected.length
  )
    throw new Error(`${label} task inventory mismatch`)
  for (let i = 0; i < selected.length; i++) {
    const result = receipt.results[i]
    if (
      !result ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      result.task !== selected[i] ||
      result.exitCode !== 0
    )
      throw new Error(`${label} result mismatch`)
  }
}
