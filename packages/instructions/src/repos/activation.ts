import { executeD1Batch, type KitD1Database, type KitD1Statement } from '@kit/db'
import * as z from 'zod'
import { InstructionsError } from '../errors'
import type { InstructionRefusal, InstructionScope, InstructionSelection } from '../types'
import { identitySchema, parseInput, parseScope, resultRows, unexpectedRows } from './rows'

export type ReadInstructionSelectionInput = { readonly scope: InstructionScope }

export type ReadInstructionSelectionResult = {
  readonly ok: true
  readonly selection: InstructionSelection
}

export type ActivateInstructionRevisionInput = {
  readonly scope: InstructionScope
  /** The revision to make active: a rollback names an earlier tested revision. */
  readonly revisionId: string
  /** The selection version the caller displayed or read; 0 while none has ever been active. */
  readonly expectedVersion: number
  /** From the App's authenticated principal. */
  readonly actorId: string
  /**
   * Optional assertion from `prepareD1BatchAssertion` on the same binding, built by server code.
   * It runs first in the batch; when it aborts, the batch rolls back and nothing changes.
   */
  readonly precondition?: KitD1Statement
}

/** SQL predicate that is true, in the statement right after the plan, only after an activation. */
const ACTIVATED_WHEN = 'changes() = 1'

export type ActivateInstructionRevisionPlan = {
  readonly ok: true
  /** The target revision. */
  readonly revisionId: string
  /** The selection version once the batch commits with an activation: `expectedVersion + 1`. */
  readonly selectionVersion: number
  /**
   * Bound, not executed: the precondition when given, the read that classifies a refusal, then
   * the conditional activation, last.
   */
  readonly statements: readonly KitD1Statement[]
  /** Put `WHERE <activatedWhen>` on the App write placed immediately after `statements`. */
  readonly activatedWhen: typeof ACTIVATED_WHEN
}

export type ActivateInstructionRevisionRefusal = InstructionRefusal<
  'revision-not-found' | 'revision-not-tested' | 'selection-conflict' | 'already-active'
>

export type ActivateInstructionRevisionResult =
  | { readonly ok: true; readonly revisionId: string; readonly version: number }
  | ActivateInstructionRevisionRefusal

const inputSchema = z.object({
  revisionId: identitySchema,
  expectedVersion: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER - 1),
  actorId: identitySchema,
  precondition: z.custom<KitD1Statement>((v) => typeof v === 'object' && v !== null).optional(),
})

/**
 * The state the activation sees, read in the same batch just before it, in refusal order
 * (ADR-0032 D3): revision in the scope, success evidence in the scope, current version, target
 * already active. Evidence is a `succeeded` trial of this revision in this scope, nothing else.
 */
const STATE_SQL = `SELECT
  EXISTS (SELECT 1 FROM kit_instruction_revisions WHERE id = ? AND org_id = ? AND automation_key = ?) AS found,
  EXISTS (SELECT 1 FROM kit_instruction_trials
    WHERE org_id = ? AND automation_key = ? AND revision_id = ? AND outcome = 'succeeded') AS tested,
  coalesce((SELECT version FROM kit_instruction_selections WHERE org_id = ? AND automation_key = ?), 0) AS version,
  coalesce((SELECT revision_id = ? FROM kit_instruction_selections WHERE org_id = ? AND automation_key = ?), 0) AS active`

/** Version 0 → 1: creates the selection only while the scope has none, for a tested revision. */
const FIRST_SQL = `INSERT INTO kit_instruction_selections
  (org_id, automation_key, revision_id, version, actor_id, activated_at)
SELECT ?, ?, ?, 1, ?, ?
WHERE NOT EXISTS (SELECT 1 FROM kit_instruction_selections WHERE org_id = ? AND automation_key = ?)
  AND EXISTS (SELECT 1 FROM kit_instruction_trials
    WHERE org_id = ? AND automation_key = ? AND revision_id = ? AND outcome = 'succeeded')
RETURNING revision_id, version`

/** Version n → n + 1: moves the selection only from the expected version to another tested revision. */
const SWITCH_SQL = `UPDATE kit_instruction_selections
SET revision_id = ?, version = version + 1, actor_id = ?, activated_at = ?
WHERE org_id = ? AND automation_key = ? AND version = ? AND revision_id <> ?
  AND EXISTS (SELECT 1 FROM kit_instruction_trials AS evidence
    WHERE evidence.org_id = ? AND evidence.automation_key = ? AND evidence.revision_id = ?
      AND evidence.outcome = 'succeeded')
RETURNING revision_id, version`

const READ_SQL = `SELECT revision_id, version, actor_id, activated_at
FROM kit_instruction_selections
WHERE org_id = ? AND automation_key = ?`

const flag = z.union([z.literal(0), z.literal(1)])
const stateRowSchema = z.object({
  found: flag,
  tested: flag,
  version: z.number().int().nonnegative(),
  active: flag,
})
const activatedRowSchema = z.object({
  revision_id: z.string(),
  version: z.number().int().positive(),
})
const selectionRowSchema = z.object({
  revision_id: z.string(),
  version: z.number().int().positive(),
  actor_id: z.string(),
  activated_at: z.number().int(),
})

/** The scope's Active revision and selection version, from one read; version 0 when none. */
export async function readInstructionSelection(
  db: KitD1Database,
  input: ReadInstructionSelectionInput,
): Promise<ReadInstructionSelectionResult> {
  const { organizationId: org, automationKey: key } = parseScope(input?.scope)
  const row = await db.prepare(READ_SQL).bind(org, key).first()
  if (row === null)
    return {
      ok: true,
      selection: { version: 0, activeRevisionId: null, actorId: null, activatedAt: null },
    }
  const parsed = selectionRowSchema.safeParse(row)
  if (!parsed.success) unexpectedRows()
  return {
    ok: true,
    selection: {
      version: parsed.data.version,
      activeRevisionId: parsed.data.revision_id,
      actorId: parsed.data.actor_id,
      activatedAt: parsed.data.activated_at,
    },
  }
}

/** Plans the compare-and-set activation for the App's own D1 batch, without executing it. */
export function planActivateInstructionRevision(
  db: KitD1Database,
  input: ActivateInstructionRevisionInput,
): ActivateInstructionRevisionPlan {
  const { organizationId: org, automationKey: key } = parseScope(input?.scope)
  const { revisionId, expectedVersion, actorId, precondition } = parseInput(inputSchema, input)
  const state = db
    .prepare(STATE_SQL)
    .bind(revisionId, org, key, org, key, revisionId, org, key, revisionId, org, key)
  const now = Date.now()
  const activate =
    expectedVersion === 0
      ? db
          .prepare(FIRST_SQL)
          .bind(org, key, revisionId, actorId, now, org, key, org, key, revisionId)
      : db
          .prepare(SWITCH_SQL)
          .bind(
            revisionId,
            actorId,
            now,
            org,
            key,
            expectedVersion,
            revisionId,
            org,
            key,
            revisionId,
          )
  return Object.freeze({
    ok: true,
    revisionId,
    selectionVersion: expectedVersion + 1,
    statements: Object.freeze(precondition ? [precondition, state, activate] : [state, activate]),
    activatedWhen: ACTIVATED_WHEN,
  })
}

/** The first failed condition in ADR-0032 D3 table order, as the batch saw it; `null` for none. */
function refusalOf(
  state: z.infer<typeof stateRowSchema>,
  expectedVersion: number,
): ActivateInstructionRevisionRefusal | null {
  if (!state.found) return { ok: false, reason: 'revision-not-found' }
  if (!state.tested) return { ok: false, reason: 'revision-not-tested' }
  if (state.version !== expectedVersion) return { ok: false, reason: 'selection-conflict' }
  if (state.active) return { ok: false, reason: 'already-active' }
  return null
}

/**
 * Reads the results of exactly the planned statements, in order. A slice whose length or rows do
 * not fit the plan throws `INPUT_INVALID`; the caller owns the offset.
 */
export function interpretActivateInstructionRevisionResults(
  plan: ActivateInstructionRevisionPlan,
  results: readonly unknown[],
): ActivateInstructionRevisionResult {
  if (!Array.isArray(results) || results.length !== plan.statements.length)
    throw new InstructionsError('INPUT_INVALID')
  const slots = results.map(resultRows)
  const stateRows = slots[slots.length - 2]
  const activated = slots[slots.length - 1]
  if (slots.some((slot) => slot === null) || stateRows?.length !== 1 || !activated)
    throw new InstructionsError('INPUT_INVALID')
  const state = stateRowSchema.safeParse(stateRows[0])
  if (!state.success || activated.length > 1) throw new InstructionsError('INPUT_INVALID')
  const refusal = refusalOf(state.data, plan.selectionVersion - 1)
  if (activated.length === 0) {
    // The read and the write ran in one transaction: a state that allowed the write cannot refuse.
    if (!refusal) throw new InstructionsError('INPUT_INVALID')
    return refusal
  }
  const row = activatedRowSchema.safeParse(activated[0])
  if (
    refusal ||
    !row.success ||
    row.data.revision_id !== plan.revisionId ||
    row.data.version !== plan.selectionVersion
  )
    throw new InstructionsError('INPUT_INVALID')
  return { ok: true, revisionId: plan.revisionId, version: plan.selectionVersion }
}

/**
 * Makes a tested revision of the scope active when `expectedVersion` is current (ADR-0032 D6): the
 * planned activation executed as a batch of its own, with the same refusals. A rollback is an
 * activation of an earlier tested revision.
 */
export async function activateInstructionRevision(
  db: KitD1Database,
  input: ActivateInstructionRevisionInput,
): Promise<ActivateInstructionRevisionResult> {
  const plan = planActivateInstructionRevision(db, input)
  return interpretActivateInstructionRevisionResults(
    plan,
    await executeD1Batch(db, [...plan.statements]),
  )
}
