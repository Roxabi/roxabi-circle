# @kit/instructions

Automation instructions per Organization: validated Automation definitions, an immutable
revision history with compare-and-set appends, bounded trials whose stored outcome is the
success evidence for one revision, a compare-and-set selection that only tested revisions reach,
and admission pins that freeze what each admitted execution runs. It authorizes nothing, runs no
Automation and holds no Product domain
([ADR-0032](../../docs/kit/architecture/adr/0032-tested-automation-instructions.md)).

## Entry points

- `@kit/instructions`: definitions, error codes and types; no SQL.
- `@kit/instructions/schema`: `instructionsDrizzleSchema` (`kitInstructionRevisions`, `kitInstructionTrials`, `kitInstructionSelections`, `kitInstructionDefaults`, `kitInstructionPins`) for the App's Drizzle schema.
- `@kit/instructions/repos`: history, trial, selection and admission operations over the App's raw D1 binding (`KitD1Database`).

## Composition

- Kit dependencies: `@kit/core` and `@kit/types` (ADR-0010 page envelope), `@kit/db`, `@kit/infer` (Profile rule and `complete`).
- Known consumers: none deployed; `apps/example-api` exercises it in tests only.
- Caller rules: [ADR-0032](../../docs/kit/architecture/adr/0032-tested-automation-instructions.md) D2–D8.

## Adopt the set

The schema is the opt-in `instructions` set: `instruction_history`
(`0038_instruction_history.sql`), then `instruction_trials` (`0039_instruction_trials.sql`), then
`instruction_selection` (`0040_instruction_selection.sql`: selections, default rows and pins). A
Product that does not adopt it syncs nothing and gains no dependency.

1. Run [schema sync](../../docs/kit/kit-schema-sync.md) with `--modules core,<recorded sets>,instructions`.
   The set stays recorded, so later Kit modules of the set append at the next sync: a Product
   that adopted `instruction_history` gets `instruction_trials` and `instruction_selection` at
   its next sync. Revisions and trials recorded before keep their evidence: a revision tried
   successfully before the upgrade is activatable after it.
2. Apply the appended files to the Deployment's D1 before deploying code that calls the
   operations. An operation whose module is not applied throws its storage error, never a refusal;
   without `instruction_trials`, `runInstructionTrial` throws `TRIAL_UNCONFIRMED` with nothing
   charged or called.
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
type InstructionSelection =
  | { version: 0; activeRevisionId: null; actorId: null; activatedAt: null } // never activated
  | { version: number; activeRevisionId: string; actorId: string; activatedAt: number } // latest activation
type InstructionPin =
  | { source: 'revision'; revisionId: string }
  | { source: 'default'; defaultVersion: string }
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
function readInstructionSelection(
  db: KitD1Database,
  input: { scope: InstructionScope },
): Promise<{ ok: true; selection: InstructionSelection }>
type ActivateInstructionRevisionInput = {
  scope: InstructionScope
  revisionId: string // a rollback names an earlier tested revision
  expectedVersion: number // the selection version the App displayed; 0 before any activation
  actorId: string
  precondition?: KitD1Statement // from prepareD1BatchAssertion, same binding
}
type ActivateInstructionRevisionRefusal = {
  ok: false
  reason: 'revision-not-found' | 'revision-not-tested' | 'selection-conflict' | 'already-active'
}
function activateInstructionRevision(
  db: KitD1Database,
  input: ActivateInstructionRevisionInput,
): Promise<{ ok: true; revisionId: string; version: number } | ActivateInstructionRevisionRefusal>
function planActivateInstructionRevision(
  db: KitD1Database,
  input: ActivateInstructionRevisionInput,
): {
  ok: true
  revisionId: string
  selectionVersion: number // expectedVersion + 1, once committed
  statements: readonly KitD1Statement[]
  activatedWhen: 'changes() = 1'
}
function interpretActivateInstructionRevisionResults(
  plan: ActivateInstructionRevisionPlan,
  results: readonly unknown[], // the results of plan.statements only, in order
): { ok: true; revisionId: string; version: number } | ActivateInstructionRevisionRefusal
type AdmitInstructionPinInput = {
  scope: InstructionScope
  admissionKey: string // 1–128 printable ASCII (U+0020–U+007E), reused by every retry
  definitions: InstructionAutomations
}
function planAdmitInstructionPin(
  db: KitD1Database,
  input: AdmitInstructionPinInput,
): Promise<
  | { ok: true; statements: readonly KitD1Statement[] }
  | { ok: false; reason: 'default-version-conflict' }
>
function interpretAdmitInstructionPinResults(
  plan: AdmitInstructionPinPlan,
  results: readonly unknown[], // the results of plan.statements only, in order
): { ok: true; pin: InstructionPin; created: boolean }
function admitInstructionPin(
  db: KitD1Database,
  input: AdmitInstructionPinInput,
): Promise<
  | { ok: true; pin: InstructionPin; created: boolean }
  | { ok: false; reason: 'default-version-conflict' }
>
function resolveInstructionPin(
  db: KitD1Database,
  input: { scope: InstructionScope; admissionKey: string },
): Promise<{ ok: true; pin: InstructionPin; content: string } | { ok: false; reason: 'pin-not-found' }>
```

Every operation reads and writes one scope. The App takes `organizationId` from its authorized
server context and `actorId` from its authenticated principal, never from a request body. A
revision of another Organization or Automation reads as `revision-not-found`; a storage failure
throws and is never a refusal or an absence. A malformed scope, id, actor or cursor, or a result
slice whose length or rows do not fit the plan, throws `INPUT_INVALID`; an append or admission for
a key absent from the definitions throws `AUTOMATION_UNKNOWN`, before any database access.
Content is non-empty, valid UTF-8 text of at most 16,384 bytes, stored as given; anything else is
`content-invalid`. No result, refusal or error carries content except `readInstructionRevision`,
`resolveInstructionPin` and the bound `statements` of an append or admission plan, which hold it
as a bind value: execute a plan, never log or serialize it.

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

## Activate a tested revision

`activateInstructionRevision` makes a revision the scope's Active revision when its expected
selection version is the current one. Read the version with `readInstructionSelection`, show it
to the human who confirms, and pass back the version that human saw. It refuses, in this order:

| Reason                | When                                                         |
| --------------------- | ------------------------------------------------------------ |
| `revision-not-found`  | No revision with that id in this Organization and Automation |
| `revision-not-tested` | The revision has no `succeeded` trial in this scope          |
| `selection-conflict`  | The selection version moved since the caller read it         |
| `already-active`      | The revision is already active at the expected version       |

Only a `succeeded` trial recorded by `runInstructionTrial` for that exact revision and scope
counts: no input flag, no trial of another revision, Automation or Organization, no unfinished or
failed trial. Each activation adds 1 to the version, so a request prepared at version 1 stays
refused after the selection moves away and back. A rollback is an activation of an earlier
tested revision. Nothing clears the selection: to return to the Product default, append a
`{ origin: 'default-copy' }` revision, try it, then activate it. After a lost acknowledgement, a
retry at the old version reports `selection-conflict`: read the selection to learn whether the
first one committed.

### Guard an activation with a precondition

As for an append, pass a `precondition` from `prepareD1BatchAssertion` on the same binding. It
runs first in the activation batch, a rollback included. When it aborts, the batch rolls back,
the selection does not change and the operation throws the D1 error unchanged. A grant revoked
after the App's check therefore cancels the activation at commit.

```ts
const precondition = prepareD1BatchAssertion(
  env.DB,
  sql`NOT EXISTS (SELECT 1 FROM app_publishers WHERE org_id = ${orgId} AND user_id = ${userId})`,
)
const result = await activateInstructionRevision(env.DB, {
  scope,
  revisionId,
  expectedVersion: displayedVersion,
  actorId: userId,
  precondition,
})
```

### Compose an activation with App writes

`planActivateInstructionRevision` validates the input, reads nothing and returns the bound
statements, the target `revisionId`, the proposed `selectionVersion` (`expectedVersion + 1`) and
the `activatedWhen` condition. `statements` holds the precondition when given, a read of the
state the activation sees, then the conditional activation, always last.
`activateInstructionRevision` runs the same plan as a batch of its own. The rules of
[Compose an append with App writes](#compose-an-append-with-app-writes) apply: same binding,
contiguous statements, the App write immediately after them, the interpreter given exactly their
results.

```ts
const plan = planActivateInstructionRevision(env.DB, input)
// WHERE clause: plan.activatedWhen
const record = env.DB.prepare(
  'INSERT INTO app_instruction_events (id, revision_id, version) SELECT ?, ?, ? WHERE changes() = 1',
).bind(eventId, plan.revisionId, plan.selectionVersion)
const results = await executeD1Batch(env.DB, [...plan.statements, record])
const outcome = interpretActivateInstructionRevisionResults(
  plan,
  results.slice(0, plan.statements.length),
)
```

On success exactly one App row commits with the activation. On a refusal or a stale version the
activation writes nothing and the guarded App write adds nothing; the interpreter reports the
refusal from the read in the same batch. A failing App write aborts the batch, which rolls the
activation back; the operation throws. A trial takes no App write.

## Admit and resolve

At the admission of each durable execution (a job, a Workflow instance, a plan run), the App
pins what it will run under a stable admission key, then every step resolves that key. The pin
is the Active revision at commit, or, while no revision has ever been active, the Product
default version current at that admission. The batch also records that default version for the
scope when it is absent; a recorded default version never changes.

- `default-version-conflict`: the scope already holds the definitions' current default version
  with other content. Ship a new default version. Planning returns it with no statement, even
  for a key that already has a pin.
- A retry with the same key returns the existing pin with `created: false`. An admission
  concurrent with an activation pins whichever selection committed first.
- `resolveInstructionPin` reads only the pin and the revision or default row it names. A replay,
  retry or resume resolves the same content after an edit, a switch, a rollback or a new
  default. `pin-not-found` means no pin under that key in this scope: fail the step; the Kit never
  substitutes the Active revision, the latest revision or the current default.

The pin adds no execution, owner, runner or retry: the caller's existing durable owner carries the
key. It mints no Capability Grant and changes no permit.

### Compose admission with App writes

`planAdmitInstructionPin` reads only the scope's default row, then returns the bound statements:
the default row, the conditional pin, then the read of the key's pin. Place the App's admission
write first, then a guard that aborts the batch when that write admitted nothing, then the
plan's statements. The pin then commits only with an admission that commits.

```ts
const plan = await planAdmitInstructionPin(env.DB, { scope, admissionKey: jobId, definitions })
if (!plan.ok) return plan // default-version-conflict: nothing to execute
const admit = env.DB.prepare('INSERT INTO app_jobs (id, org_id) VALUES (?, ?)').bind(jobId, orgId)
const admitted = prepareD1BatchAssertion(env.DB, sql`changes() <> 1`)
const results = await executeD1Batch(env.DB, [admit, admitted, ...plan.statements])
const { pin } = interpretAdmitInstructionPinResults(plan, results.slice(2, 2 + plan.statements.length))
// Each step of the job, including a replay or resume:
const resolved = await resolveInstructionPin(env.DB, { scope, admissionKey: jobId })
```

A failing App write, or one that admits nothing such as an idempotent retry, aborts the batch:
neither the pin nor the App row commits. An App whose admission writes nothing on a retry
resolves the existing pin instead of planning again. A conflicting default row recorded between
planning and commit also aborts the batch. `admitInstructionPin` commits the pin alone; if the
caller then fails to create its execution, the pin stays and a retry with the same key receives
it.

## Limits

- Evidence does not expire: a later change of Profile, validation or default leaves it valid.
- The Kit keeps the current selection with its latest actor and time, not a log of activations.
- Revisions, trials, selections, default rows and pins accumulate; storage refuses deleting
  trials, selections, default rows and pins, and keeps any revision one of them names. An
  admission that never runs leaves an unused pin.
- While the definitions reuse a recorded default version for other content, every admission in
  that scope is refused; resolution is unaffected.

## Development

- Where to add: `src/definitions.ts` for definitions; `src/repos/` for operations.
- Test: `bun run --filter @kit/instructions test`
- Typecheck: `bun run --filter @kit/instructions typecheck`
