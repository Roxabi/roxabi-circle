/** Drizzle declarations of the opt-in `instructions` set (ADR-0032 D9), composed by the App. */
import { foreignKey, index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'

/** Module `instruction_history`: immutable revisions per Organization and Automation. */
export const kitInstructionRevisions = sqliteTable(
  'kit_instruction_revisions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    automationKey: text('automation_key').notNull(),
    sequence: integer('sequence').notNull(),
    parentId: text('parent_id'),
    content: text('content').notNull(),
    origin: text('origin', { enum: ['edit', 'default-copy'] }).notNull(),
    defaultVersion: text('default_version'),
    actorId: text('actor_id').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    unique().on(table.orgId, table.automationKey, table.sequence),
    unique().on(table.orgId, table.automationKey, table.id),
    foreignKey({
      columns: [table.orgId, table.automationKey, table.parentId],
      foreignColumns: [table.orgId, table.automationKey, table.id],
    }),
  ],
)

/**
 * Module `instruction_trials`: one row per reserved trial, the Organization's daily charge. A row
 * starts unfinished and records its outcome once; it holds no content and is never deleted.
 */
export const kitInstructionTrials = sqliteTable(
  'kit_instruction_trials',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').notNull(),
    automationKey: text('automation_key').notNull(),
    revisionId: text('revision_id').notNull(),
    actorId: text('actor_id').notNull(),
    /** `YYYY-MM-DD`, the UTC day of the reservation. */
    day: text('day').notNull(),
    reservedAt: integer('reserved_at').notNull(),
    profile: text('profile').notNull(),
    maxAttempts: integer('max_attempts').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    totalTokens: integer('total_tokens').notNull(),
    outcome: text('outcome', { enum: ['succeeded', 'failed'] }),
    failure: text('failure', {
      enum: [
        'inference-failed',
        'budget-refused',
        'output-invalid',
        'validator-error',
        'ceiling-exceeded',
      ],
    }),
    attempts: integer('attempts'),
    tokens: integer('tokens'),
    finishedAt: integer('finished_at'),
  },
  (table) => [
    index('kit_instruction_trials_org_day').on(table.orgId, table.day),
    index('kit_instruction_trials_scope').on(
      table.orgId,
      table.automationKey,
      table.reservedAt,
      table.id,
    ),
    index('kit_instruction_trials_revision').on(
      table.orgId,
      table.automationKey,
      table.revisionId,
      table.reservedAt,
      table.id,
    ),
    foreignKey({
      columns: [table.orgId, table.automationKey, table.revisionId],
      foreignColumns: [
        kitInstructionRevisions.orgId,
        kitInstructionRevisions.automationKey,
        kitInstructionRevisions.id,
      ],
    }),
  ],
)

export const instructionsDrizzleSchema = { kitInstructionRevisions, kitInstructionTrials }
