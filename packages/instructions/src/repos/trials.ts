import { executeD1Batch, type KitD1Database, type KitD1Statement } from '@kit/db'
import { configuredProfile, type InferConfig, InferError, type InferenceBinding } from '@kit/infer'
import * as z from 'zod'
import { declaredAutomation, type InstructionAutomations } from '../definitions'
import { InstructionsError } from '../errors'
import {
  INSTRUCTION_TRIALS_PER_DAY,
  type InstructionRefusal,
  type InstructionScope,
  type InstructionTrialFailure,
} from '../types'
import { readInstructionRevision } from './history'
import { identitySchema, parseInput, parseScope, resultRows, unexpectedRows } from './rows'
import { type AttemptVerdict, attemptTrial, type TrialFinish } from './trial-attempts'

/** The App's server bindings and config; never request data. */
export type InstructionTrialDependencies = {
  /** The App's D1 binding; `precondition` is prepared on it. */
  readonly db: KitD1Database
  /** The Workers AI binding, as `complete` takes it. */
  readonly ai: InferenceBinding
  /** The ADR-0029 server config; the trial reduces it to the definition's Profile. */
  readonly inferConfig: InferConfig
}

export type InstructionTrialValidation<P> = AttemptVerdict<P>

export type RunInstructionTrialInput<I, P> = {
  readonly scope: InstructionScope
  readonly revisionId: string
  /** The App's trial input: passed to `buildPrompt` and `validate` only, never stored. */
  readonly input: I
  /** Builds the prompt from the revision's stored content; a throw is `PROMPT_FAILED`. */
  readonly buildPrompt: (args: {
    readonly instructions: string
    readonly input: I
  }) => string | Promise<string>
  /** Accepts or refuses one attempt's output; a throw ends the trial as `validator-error`. */
  readonly validate: (args: {
    readonly input: I
    readonly output: string
  }) => InstructionTrialValidation<P> | Promise<InstructionTrialValidation<P>>
  /** From the App's authenticated principal. */
  readonly actorId: string
  /** The set built once by `defineInstructionAutomations`. */
  readonly definitions: InstructionAutomations
  /**
   * Optional assertion from `prepareD1BatchAssertion` on `db`, built by server code. It runs first
   * in the reservation batch; when it aborts, nothing is charged or called.
   */
  readonly precondition?: KitD1Statement
}

export type RunInstructionTrialResult<P> =
  | {
      readonly ok: true
      readonly trialId: string
      readonly outcome: 'succeeded'
      /** For the caller the App authorized only; the Kit keeps no copy. */
      readonly preview: P
    }
  | {
      readonly ok: true
      readonly trialId: string
      readonly outcome: 'failed'
      readonly failure: InstructionTrialFailure
    }
  | InstructionRefusal<'revision-not-found' | 'trial-quota-exhausted'>

const callable = z.custom<(...args: never[]) => unknown>((value) => typeof value === 'function')
const inputSchema = z.object({
  revisionId: identitySchema,
  actorId: identitySchema,
  buildPrompt: callable,
  validate: callable,
  precondition: z.custom<KitD1Statement>((v) => typeof v === 'object' && v !== null).optional(),
})
// Custom checks keep the App's objects: a binding's `run` keeps its receiver.
const dependenciesSchema = z.object({
  db: z.custom<KitD1Database>((v) => typeof v === 'object' && v !== null),
  ai: z.custom<InferenceBinding>(
    (v) => typeof v === 'object' && v !== null && 'run' in v && typeof v.run === 'function',
  ),
  inferConfig: z.custom<InferConfig>((v) => typeof v === 'object' && v !== null),
})
const writtenRowSchema = z.object({ id: z.string() })

/** Reserves the trial only while the Organization's count for the day is below the limit. */
const RESERVE_SQL = `INSERT INTO kit_instruction_trials
  (id, org_id, automation_key, revision_id, actor_id, day, reserved_at, profile, max_attempts, output_tokens, total_tokens)
SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
WHERE (SELECT count(*) FROM kit_instruction_trials WHERE org_id = ? AND day = ?) < ?
RETURNING id`

/** Records the outcome once, only while the trial is still unfinished. */
const FINISH_SQL = `UPDATE kit_instruction_trials
SET outcome = ?, failure = ?, attempts = ?, tokens = ?, finished_at = ?
WHERE id = ? AND org_id = ? AND automation_key = ? AND outcome IS NULL
RETURNING id`

/**
 * The server config reduced to the definition's Profile with log collection off, after the
 * connector's own check of the whole config: an invalid or duplicated list is never laundered.
 */
function trialConfig(config: InferConfig, profile: string): InferConfig {
  try {
    configuredProfile(config, profile)
  } catch (error) {
    if (error instanceof InferError) throw new InstructionsError('DEFINITION_INVALID')
    throw error
  }
  return { gatewayId: config.gatewayId, profiles: [{ name: profile, collectLog: false }] }
}

/** The App's prompt; any throw or non-string is `PROMPT_FAILED`, never its error. */
async function prompted<I, P>(input: RunInstructionTrialInput<I, P>, instructions: string) {
  let prompt: unknown
  try {
    prompt = await input.buildPrompt({ instructions, input: input.input })
  } catch {
    throw new InstructionsError('PROMPT_FAILED')
  }
  if (typeof prompt !== 'string') throw new InstructionsError('PROMPT_FAILED')
  return prompt
}

/** The App's verdict on one output; `null` when `validate` throws or answers another shape. */
async function verdict<I, P>(
  input: RunInstructionTrialInput<I, P>,
  output: string,
): Promise<AttemptVerdict<P> | null> {
  try {
    const answer: unknown = await input.validate({ input: input.input, output })
    if (typeof answer !== 'object' || answer === null || !('valid' in answer)) return null
    if (answer.valid === false) return { valid: false }
    if (answer.valid !== true) return null
    // The preview is the App's own value of type P; the Kit passes it through unread.
    const preview = ('preview' in answer ? answer.preview : undefined) as P
    return { valid: true, preview }
  } catch {
    return null
  }
}

/** The id of the single row the last statement wrote, or `null` when it wrote nothing. */
function writtenId(results: readonly unknown[]): string | null {
  const rows = resultRows(results[results.length - 1])
  if (!rows || rows.length > 1) unexpectedRows()
  if (rows.length === 0) return null
  const row = writtenRowSchema.safeParse(rows[0])
  return row.success ? row.data.id : unexpectedRows()
}

/**
 * Tries one stored revision under the definition's Profile and ceiling, charged to the
 * Organization's UTC day (ADR-0032 D5). Only a Kit-run attempt whose output `validate` accepts
 * records success evidence. From the reservation on, a storage or unexpected failure throws
 * `TRIAL_UNCONFIRMED` with the trial id; `readInstructionTrial` then returns what was stored.
 */
export async function runInstructionTrial<I, P>(
  deps: InstructionTrialDependencies,
  input: RunInstructionTrialInput<I, P>,
): Promise<RunInstructionTrialResult<P>> {
  const scope = parseScope(input?.scope)
  const { revisionId, actorId, precondition } = parseInput(inputSchema, input)
  const { db, ai, inferConfig } = parseInput(dependenciesSchema, deps)
  const { inference } = declaredAutomation(input.definitions, scope.automationKey)
  const config = trialConfig(inferConfig, inference.profile)
  const read = await readInstructionRevision(db, { scope, revisionId })
  if (!read.ok) return read
  const prompt = await prompted(input, read.revision.content)

  const trialId = crypto.randomUUID()
  const { organizationId: org, automationKey: key } = scope
  let finish: TrialFinish<P>
  try {
    const reservedAt = Date.now()
    const day = new Date(reservedAt).toISOString().slice(0, 10)
    const reserve = db
      .prepare(RESERVE_SQL)
      .bind(
        trialId,
        org,
        key,
        revisionId,
        actorId,
        day,
        reservedAt,
        inference.profile,
        inference.attempts,
        inference.outputTokens,
        inference.totalTokens,
        org,
        day,
        INSTRUCTION_TRIALS_PER_DAY,
      )
    const statements = precondition ? [precondition, reserve] : [reserve]
    const reserved = writtenId(await executeD1Batch(db, statements))
    if (reserved === null) return { ok: false, reason: 'trial-quota-exhausted' }
    if (reserved !== trialId) unexpectedRows()

    finish = await attemptTrial(ai, config, inference, prompt, (output) => verdict(input, output))
    const record = db
      .prepare(FINISH_SQL)
      .bind(
        finish.outcome,
        finish.outcome === 'failed' ? finish.failure : null,
        finish.attempts,
        finish.tokens,
        Date.now(),
        trialId,
        org,
        key,
      )
    if (writtenId(await executeD1Batch(db, [record])) !== trialId) unexpectedRows()
  } catch {
    // The stored trial is the only outcome; no cause, text or preview leaves.
    throw new InstructionsError('TRIAL_UNCONFIRMED', trialId)
  }
  return finish.outcome === 'succeeded'
    ? { ok: true, trialId, outcome: 'succeeded', preview: finish.preview }
    : { ok: true, trialId, outcome: 'failed', failure: finish.failure }
}
