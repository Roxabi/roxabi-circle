-- Automation instruction trials (ADR-0032 D5): second module of the opt-in `instructions` set.
-- One row per reserved trial: it is the Organization's charge for its UTC day, kept on every
-- outcome. A row starts unfinished and records its outcome once; a `succeeded` row is the success
-- evidence for exactly one Organization, Automation and revision. No row holds instructions,
-- input, prompt, output, preview or error text, and no row is deleted.
CREATE TABLE kit_instruction_trials (
  id TEXT PRIMARY KEY NOT NULL CHECK (typeof(id) = 'text' AND length(id) BETWEEN 1 AND 256 AND instr(id, char(0)) = 0),
  org_id TEXT NOT NULL CHECK (typeof(org_id) = 'text' AND length(org_id) BETWEEN 1 AND 256 AND instr(org_id, char(0)) = 0),
  automation_key TEXT NOT NULL CHECK (length(automation_key) BETWEEN 1 AND 64 AND automation_key GLOB '[a-z]*' AND automation_key NOT GLOB '*[^a-z0-9._-]*'),
  revision_id TEXT NOT NULL,
  actor_id TEXT NOT NULL CHECK (typeof(actor_id) = 'text' AND length(actor_id) BETWEEN 1 AND 256 AND instr(actor_id, char(0)) = 0),
  day TEXT NOT NULL CHECK (typeof(day) = 'text' AND day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reserved_at INTEGER NOT NULL CHECK (typeof(reserved_at) = 'integer'),
  profile TEXT NOT NULL CHECK (length(profile) BETWEEN 1 AND 64 AND profile GLOB '[A-Za-z0-9]*' AND profile NOT GLOB '*[^A-Za-z0-9_-]*'),
  max_attempts INTEGER NOT NULL CHECK (typeof(max_attempts) = 'integer' AND max_attempts >= 1),
  output_tokens INTEGER NOT NULL CHECK (typeof(output_tokens) = 'integer' AND output_tokens >= 1),
  total_tokens INTEGER NOT NULL CHECK (typeof(total_tokens) = 'integer' AND total_tokens >= 1),
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('succeeded', 'failed')),
  failure TEXT CHECK (failure IS NULL OR failure IN ('inference-failed', 'budget-refused', 'output-invalid', 'validator-error', 'ceiling-exceeded')),
  attempts INTEGER CHECK (attempts IS NULL OR (typeof(attempts) = 'integer' AND attempts BETWEEN 1 AND max_attempts)),
  tokens INTEGER CHECK (tokens IS NULL OR (typeof(tokens) = 'integer' AND tokens >= 0)),
  finished_at INTEGER CHECK (finished_at IS NULL OR typeof(finished_at) = 'integer'),
  CHECK ((outcome IS NULL) = (finished_at IS NULL)),
  CHECK ((outcome IS NULL) = (attempts IS NULL)),
  CHECK ((outcome IS NULL) = (tokens IS NULL)),
  CHECK ((outcome IS 'failed') = (failure IS NOT NULL)),
  FOREIGN KEY (org_id, automation_key, revision_id) REFERENCES kit_instruction_revisions (org_id, automation_key, id)
);
CREATE INDEX kit_instruction_trials_org_day ON kit_instruction_trials (org_id, day);
CREATE INDEX kit_instruction_trials_scope ON kit_instruction_trials (org_id, automation_key, reserved_at, id);
CREATE INDEX kit_instruction_trials_revision ON kit_instruction_trials (org_id, automation_key, revision_id, reserved_at, id);
-- The Kit's reservation inserts only below the daily limit; this backstop refuses any other insert
-- past it, and any trial that does not start unfinished.
CREATE TRIGGER kit_instruction_trials_reserve
BEFORE INSERT ON kit_instruction_trials
WHEN NEW.outcome IS NOT NULL
  OR (SELECT count(*) FROM kit_instruction_trials WHERE org_id = NEW.org_id AND day = NEW.day) >= 5
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_trials: a trial starts unfinished, within the daily limit');
END;
CREATE TRIGGER kit_instruction_trials_finish_once
BEFORE UPDATE ON kit_instruction_trials
WHEN OLD.outcome IS NOT NULL
  OR NEW.outcome IS NULL
  OR NEW.id IS NOT OLD.id
  OR NEW.org_id IS NOT OLD.org_id
  OR NEW.automation_key IS NOT OLD.automation_key
  OR NEW.revision_id IS NOT OLD.revision_id
  OR NEW.actor_id IS NOT OLD.actor_id
  OR NEW.day IS NOT OLD.day
  OR NEW.reserved_at IS NOT OLD.reserved_at
  OR NEW.profile IS NOT OLD.profile
  OR NEW.max_attempts IS NOT OLD.max_attempts
  OR NEW.output_tokens IS NOT OLD.output_tokens
  OR NEW.total_tokens IS NOT OLD.total_tokens
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_trials: only an unfinished trial records its outcome, once');
END;
CREATE TRIGGER kit_instruction_trials_kept
BEFORE DELETE ON kit_instruction_trials
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_trials: a charged trial is never deleted');
END;
