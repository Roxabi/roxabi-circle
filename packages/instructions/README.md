# @kit/instructions

Automation instructions per Organization: validated Automation definitions, an immutable
revision history with compare-and-set appends, and bounded trials whose stored outcome is the
success evidence for one revision. It authorizes nothing, runs no Automation and holds no
Product domain ([ADR-0032](../../docs/kit/architecture/adr/0032-tested-automation-instructions.md)).
Selection with admission pins (D6, D7) comes in a later change.

## Entry points

- `@kit/instructions`: definitions, error codes and types; no SQL.
- `@kit/instructions/schema`: `instructionsDrizzleSchema` (`kitInstructionRevisions`, `kitInstructionTrials`) for the App's Drizzle schema.
- `@kit/instructions/repos`: history and trial operations over the App's raw D1 binding (`KitD1Database`).

## Composition

- Kit dependencies: `@kit/core` and `@kit/types` (ADR-0010 page envelope), `@kit/db`, `@kit/infer` (Profile rule and `complete`).
- Known consumers: none deployed; `apps/example-api` exercises it in tests only.
- Caller rules: [ADR-0032](../../docs/kit/architecture/adr/0032-tested-automation-instructions.md) D2–D5 and D8.

## Adopt the set

The schema is the opt-in `instructions` set: `instruction_history`
(`0038_instruction_history.sql`), then `instruction_trials` (`0039_instruction_trials.sql`). A
Product that does not adopt it syncs nothing and gains no dependency.

1. Run [schema sync](../../docs/kit/kit-schema-sync.md) with `--modules core,<recorded sets>,instructions`.
   The set stays recorded, so later Kit modules of the set append at the next sync: a Product
   that adopted `instruction_history` gets `instruction_trials` at its next sync.
2. Apply the appended files to the Deployment's D1 before deploying code that calls the
   operations. An operation whose module is not applied throws its storage error; without
   `instruction_trials`, `runInstructionTrial` throws `TRIAL_UNCONFIRMED` with nothing charged or
   called.
3. Compose `instructionsDrizzleSchema` from `@kit/instructions/schema` and call the operations
   from server code, after the Product's own authorization.

## Interface

```ts
// @kit/instructions
function defineInstructionAutomations(
  definitions: readonly InstructionAutomationDefinition[],
): InstructionAutomations // throws DEFINITION_INVALID
type InstructionAutomationDefinition = {
  key: string // 1–64 of [a-z0-9._-], starting with a letter; unique in the set
  inference: { profile: string; attempts: number; outputTokens: number; totalTokens: number }
  default: { version: string; content: string } // version: 1–64 of [A-Za-z0-9._-]
}
type InstructionScope = { organizationId: string; automationKey: string }
type InstructionRevisionSummary = {
  id: string // Kit-minted, opaque
  sequence: number // 1, then one more per append in the scope
  parentId: string | null // the head it was appended against
  actorId: string
  createdAt: number // epoch ms
} & (
  | { origin: 'edit'; defaultVersion: null }
  | { origin: 'default-copy'; defaultVersion: string }
)
type InstructionRevision = InstructionRevisionSummary & { content: string }
type InstructionTrialFailure =
  | 'inference-failed' // an InferError other than BUDGET_REFUSED
  | 'budget-refused'
  | 'output-invalid'
  | 'validator-error'
  | 'ceiling-exceeded'
type InstructionTrial = {
  id: string // Kit-minted, opaque
  revisionId: string
  actorId: string
  day: string // YYYY-MM-DD, the UTC day of the reservation, charged to it
  reservedAt: number // epoch ms
  profile: string
  ceiling: { attempts: number; outputTokens: number; totalTokens: number }
} & (
  | { outcome: 'unfinished'; failure: null; attempts: null; tokens: null; finishedAt: null }
  | { outcome: 'succeeded'; failure: null; attempts: number; tokens: number; finishedAt: number }
  | { outcome: 'failed'; failure: InstructionTrialFailure; attempts: number; tokens: number; finishedAt: number }
)
class InstructionsError extends Error {
  code:
    | 'DEFINITION_INVALID'
    | 'AUTOMATION_UNKNOWN'
    | 'INPUT_INVALID'
    | 'PROMPT_FAILED'
    | 'TRIAL_UNCONFIRMED' // message is the code
  trialId?: string // set on TRIAL_UNCONFIRMED only
}
const INSTRUCTION_CONTENT_MAX_BYTES = 16_384
const INSTRUCTION_TRIALS_PER_DAY = 5

// @kit/instructions/repos
function listInstructionRevisions(
  db: KitD1Database,
  input: { scope: InstructionScope; page?: { limit?: number; cursor?: string | null } },
): Promise<{ ok: true; headId: string | null; page: ListPage<InstructionRevisionSummary> }>
function readInstructionRevision(
  db: KitD1Database,
  input: { scope: InstructionScope; revisionId: string },
): Promise<{ ok: true; revision: InstructionRevision } | { ok: false; reason: 'revision-not-found' }>
type AppendInstructionRevisionInput = {
  scope: InstructionScope
  expectedHeadId: string | null
  revision: { origin: 'edit'; content: string } | { origin: 'default-copy' }
  actorId: string
  definitions: InstructionAutomations
  precondition?: KitD1Statement // from prepareD1BatchAssertion, same binding
}
function appendInstructionRevision(
  db: KitD1Database,
  input: AppendInstructionRevisionInput,
): Promise<
  | { ok: true; revision: InstructionRevisionSummary }
  | { ok: false; reason: 'head-conflict' | 'content-invalid' }
>
function planAppendInstructionRevision(
  db: KitD1Database,
  input: AppendInstructionRevisionInput,
):
  | { ok: true; revisionId: string; statements: readonly KitD1Statement[]; appendedWhen: 'changes() = 1' }
  | { ok: false; reason: 'content-invalid' }
function interpretAppendInstructionRevisionResults(
  plan: AppendInstructionRevisionPlan,
  results: readonly unknown[], // the results of plan.statements only, in order
): { ok: true; revision: InstructionRevisionSummary } | { ok: false; reason: 'head-conflict' }
function runInstructionTrial<I, P>(
  deps: { db: KitD1Database; ai: InferenceBinding; inferConfig: InferConfig },
  input: {
    scope: InstructionScope
    revisionId: string
    input: I // passed to buildPrompt and validate only, never stored
    buildPrompt: (args: { instructions: string; input: I }) => string | Promise<string>
    validate: (args: { input: I; output: string }) =>
      | { valid: true; preview: P }
      | { valid: false }
      | Promise<{ valid: true; preview: P } | { valid: false }>
    actorId: string
    definitions: InstructionAutomations
    precondition?: KitD1Statement // from prepareD1BatchAssertion, same binding
  },
): Promise<
  | { ok: true; trialId: string; outcome: 'succeeded'; preview: P }
  | { ok: true; trialId: string; outcome: 'failed'; failure: InstructionTrialFailure }
  | { ok: false; reason: 'revision-not-found' | 'trial-quota-exhausted' }
> // throws DEFINITION_INVALID, PROMPT_FAILED, TRIAL_UNCONFIRMED
function readInstructionTrial(
  db: KitD1Database,
  input: { scope: InstructionScope; trialId: string },
): Promise<{ ok: true; trial: InstructionTrial } | { ok: false; reason: 'trial-not-found' }>
function listInstructionTrials(
  db: KitD1Database,
  input: {
    scope: InstructionScope
    revisionId?: string
    page?: { limit?: number; cursor?: string | null }
  },
): Promise<{ ok: true; page: ListPage<InstructionTrial> }> // newest reservation first
```

Every operation reads and writes one scope. The App takes `organizationId` from its authorized
server context and `actorId` from its authenticated principal, never from a request body. A
revision of another Organization or Automation reads as `revision-not-found`; a storage failure
throws and is never a refusal or an absence. A malformed scope, id, actor or cursor, or a result
slice whose length or rows do not fit the plan, throws `INPUT_INVALID`; an append for a key absent
from the definitions throws `AUTOMATION_UNKNOWN`. Content is non-empty, valid UTF-8 text of at
most 16,384 bytes, stored as given; anything else is `content-invalid`. No result, refusal or
error carries content except `readInstructionRevision` and the bound `statements` of a plan,
which hold it as a bind value: execute a plan, never log or serialize it.

An append commits only against the current head (`null` for an empty history). Of two writers
against one head, one commits and the other gets `head-conflict` with nothing written. A
revision never changes; an append never activates anything and a new revision is untested,
even with content equal to a tested one. `{ origin: 'default-copy' }` records the definition's
current default content and version as an ordinary revision.

After a lost acknowledgement, a retried append reports `head-conflict`: list the history to learn
whether the first one committed.

## Guard an append with a precondition

Authorization can change between the App's check and the commit. Pass a `precondition` prepared
by server code with [`prepareD1BatchAssertion`](../db/README.md#guarded-d1-batches) on the
same binding. The Kit places it first in the batch that appends. When it aborts, D1 rolls back
the whole batch: no revision is created and the operation throws the D1 error unchanged. The Kit
does not read the error text or turn it into a refusal; to answer the caller, the App re-checks
its own policy. The precondition encodes Product policy; the Kit never decides it.

```ts
const precondition = prepareD1BatchAssertion(
  env.DB,
  sql`NOT EXISTS (SELECT 1 FROM app_editors WHERE org_id = ${orgId} AND user_id = ${userId})`,
)
const result = await appendInstructionRevision(env.DB, { ...input, precondition })
```

## Compose an append with App writes

For an App that must record a successful append in the same transaction, the planner follows
the [`planAdmitNotifications`](../notifications/README.md#composing-admission-with-app-writes)
pattern. `planAppendInstructionRevision` validates the input and returns, without executing
them, the bound statements, the Kit-minted `revisionId` and the `appendedWhen` condition, or
`content-invalid` and no statement. `statements` holds the precondition when given, then one
conditional insert, always last. `appendInstructionRevision` runs the same plan as a batch of
its own and interprets it the same way.

1. Use the same binding for planning, the App's statements and `executeD1Batch`.
2. Keep `plan.statements` contiguous and in order. App assertions may precede them.
3. Place the App write that records the append immediately after `plan.statements` and guard it
   with `appendedWhen`: `changes() = 1` is true there only when the insert added the revision.
   No statement, assertion excepted, may sit between them.
4. Pass `interpretAppendInstructionRevisionResults` exactly the results of `plan.statements`,
   sliced by their offset in the returned array. The interpreter checks the slice's length and
   rows, not its offset: a shifted slice can misreport the outcome.
5. Treat the plan like the content it binds: keep it out of logs, errors and responses.

```ts
const plan = planAppendInstructionRevision(env.DB, input)
if (!plan.ok) return plan // content-invalid: nothing to execute
// WHERE clause: plan.appendedWhen
const record = env.DB.prepare(
  'INSERT INTO app_instruction_events (id, revision_id) SELECT ?, ? WHERE changes() = 1',
).bind(eventId, plan.revisionId)
const results = await executeD1Batch(env.DB, [...plan.statements, record])
const outcome = interpretAppendInstructionRevisionResults(plan, results.slice(0, plan.statements.length))
```

On success exactly one App row commits with the revision. On `head-conflict` the insert adds
nothing and the guarded App write adds nothing. A failing App write aborts the batch, which rolls
the revision back; the operation throws. The App owns its row, its policy and its audit.

## Try a revision

`runInstructionTrial` runs the revision's stored content, through the App's `buildPrompt`, on
the definition's Profile, and records the outcome. Each Organization has 5 trials per UTC day on
one D1, shared by every Automation, App and entry point. In order:

1. The definition's Profile must be configured under the `@kit/infer` rule (`configuredProfile`),
   else `DEFINITION_INVALID`; the revision is read in the scope, else `revision-not-found`;
   `buildPrompt` runs, and a throw or a non-string is `PROMPT_FAILED`. None of these charges or
   calls anything.
2. One batch reserves the trial while the Organization's day holds fewer than 5, else
   `trial-quota-exhausted` with nothing written. Of concurrent requests for the last slot,
   exactly one reserves. The charge stays on every later outcome.
3. Each attempt calls `complete` with only that Profile, `collectLog: false`, and `maxTokens` the
   smaller of `outputTokens` and the remaining `totalTokens`. Reported usage above `totalTokens`
   ends the trial as `ceiling-exceeded` and discards the output. `validate` accepts or refuses the
   output. An invalid output, a timeout or an exhausted gateway retries while an attempt and
   tokens remain; a 429 ends the trial as `budget-refused`, and a malformed answer, whose usage
   never reaches the Kit, as `inference-failed`.
4. One write records the outcome. Only a valid output after a bounded call writes `succeeded`,
   which is the success evidence for that Organization, Automation and revision.

The Kit stores, logs and returns no instructions, input, prompt, output, preview, gateway id or
error text, except the preview in a successful result. Return it only to the caller you
authorized. An error thrown by `buildPrompt` or `validate` is never propagated: capture your own
inside the function. A trial writes no App data, runs no Automation and activates nothing; keep
both functions free of effects.

### Recover an unconfirmed trial

From the reservation on, a storage failure, an aborted precondition or an unexpected error from
the inference call throws `TRIAL_UNCONFIRMED` with `trialId` and nothing else. Read that trial
before trying again:

| `readInstructionTrial`  | Meaning                                                                   |
| ----------------------- | ------------------------------------------------------------------------- |
| `trial-not-found`       | The reservation rolled back, or its precondition aborted: nothing charged |
| `unfinished`            | Charged, never evidence; nothing completes it                             |
| `succeeded` or `failed` | The finish committed; only `succeeded` is evidence                        |

### Guard a reservation with a precondition

As for an append, pass a `precondition` from `prepareD1BatchAssertion` on the same binding. It
runs first in the reservation batch. When it aborts, the batch rolls back: no count changes, no
trial exists, no call follows, and the operation throws `TRIAL_UNCONFIRMED`, whose trial reads
`trial-not-found`. The Kit never re-checks your condition after the reservation commits, so a
grant revoked during the call keeps the charge and the outcome.

```ts
const precondition = prepareD1BatchAssertion(
  env.DB,
  sql`NOT EXISTS (SELECT 1 FROM app_testers WHERE org_id = ${orgId} AND user_id = ${userId})`,
)
const result = await runInstructionTrial(
  { db: env.DB, ai: env.AI, inferConfig },
  { scope, revisionId, input, buildPrompt, validate, actorId: userId, definitions, precondition },
)
```

## Development

- Where to add: `src/definitions.ts` for definitions; `src/repos/` for operations.
- Test: `bun run --filter @kit/instructions test`
- Typecheck: `bun run --filter @kit/instructions typecheck`
