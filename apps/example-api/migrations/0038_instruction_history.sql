-- Automation instruction history (ADR-0032 D4): first module of the opt-in `instructions` set.
-- One row per immutable revision of the instructions one Organization gives one Automation.
-- An append inserts only against the current head; the sequence is unique in the scope, so of
-- two writers against one head exactly one commits. No row ever changes.
CREATE TABLE kit_instruction_revisions (
  id TEXT PRIMARY KEY NOT NULL CHECK (typeof(id) = 'text' AND length(id) BETWEEN 1 AND 256 AND instr(id, char(0)) = 0),
  org_id TEXT NOT NULL CHECK (typeof(org_id) = 'text' AND length(org_id) BETWEEN 1 AND 256 AND instr(org_id, char(0)) = 0),
  automation_key TEXT NOT NULL CHECK (length(automation_key) BETWEEN 1 AND 64 AND automation_key GLOB '[a-z]*' AND automation_key NOT GLOB '*[^a-z0-9._-]*'),
  sequence INTEGER NOT NULL CHECK (typeof(sequence) = 'integer' AND sequence >= 1),
  parent_id TEXT,
  content TEXT NOT NULL CHECK (typeof(content) = 'text' AND length(CAST(content AS BLOB)) BETWEEN 1 AND 16384),
  origin TEXT NOT NULL CHECK (origin IN ('edit', 'default-copy')),
  default_version TEXT CHECK (default_version IS NULL OR (length(default_version) BETWEEN 1 AND 64 AND default_version NOT GLOB '*[^A-Za-z0-9._-]*')),
  actor_id TEXT NOT NULL CHECK (typeof(actor_id) = 'text' AND length(actor_id) BETWEEN 1 AND 256 AND instr(actor_id, char(0)) = 0),
  created_at INTEGER NOT NULL CHECK (typeof(created_at) = 'integer'),
  CHECK ((sequence = 1) = (parent_id IS NULL)),
  CHECK ((origin = 'default-copy') = (default_version IS NOT NULL)),
  UNIQUE (org_id, automation_key, sequence),
  UNIQUE (org_id, automation_key, id),
  FOREIGN KEY (org_id, automation_key, parent_id) REFERENCES kit_instruction_revisions (org_id, automation_key, id)
);
CREATE TRIGGER kit_instruction_revisions_immutable
BEFORE UPDATE ON kit_instruction_revisions
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_revisions: a revision never changes');
END;
