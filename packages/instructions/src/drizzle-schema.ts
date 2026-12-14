/** Drizzle declarations of the opt-in `instructions` set (ADR-0032 D9), composed by the App. */
import { foreignKey, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'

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

export const instructionsDrizzleSchema = { kitInstructionRevisions }
