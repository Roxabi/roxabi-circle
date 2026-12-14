-- Automation instruction selection and admission pins (ADR-0032 D6, D7): third module of the
-- opt-in `instructions` set. A selection names one scope's Active revision under a version that
-- grows by one per activation and never clears; only a revision with success evidence in the scope
-- becomes active. A default row records one Product default version's content per scope, once. A
-- pin freezes, per admission key, the Active revision at admission or, while none is active, the
-- default version. Default rows and pins never change, and no row of this module is deleted.
CREATE TABLE kit_instruction_selections (
  org_id TEXT NOT NULL CHECK (typeof(org_id) = 'text' AND length(org_id) BETWEEN 1 AND 256 AND instr(org_id, char(0)) = 0),
  automation_key TEXT NOT NULL CHECK (length(automation_key) BETWEEN 1 AND 64 AND automation_key GLOB '[a-z]*' AND automation_key NOT GLOB '*[^a-z0-9._-]*'),
  revision_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (typeof(version) = 'integer' AND version >= 1),
  actor_id TEXT NOT NULL CHECK (typeof(actor_id) = 'text' AND length(actor_id) BETWEEN 1 AND 256 AND instr(actor_id, char(0)) = 0),
  activated_at INTEGER NOT NULL CHECK (typeof(activated_at) = 'integer'),
  PRIMARY KEY (org_id, automation_key),
  FOREIGN KEY (org_id, automation_key, revision_id) REFERENCES kit_instruction_revisions (org_id, automation_key, id)
);
-- The Kit's compare-and-set writes only these transitions; these backstops refuse any other.
CREATE TRIGGER kit_instruction_selections_first
BEFORE INSERT ON kit_instruction_selections
WHEN NEW.version IS NOT 1
  OR NOT EXISTS (SELECT 1 FROM kit_instruction_trials WHERE org_id = NEW.org_id AND automation_key = NEW.automation_key AND revision_id = NEW.revision_id AND outcome = 'succeeded')
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_selections: a first activation has version 1 and success evidence');
END;
CREATE TRIGGER kit_instruction_selections_switch
BEFORE UPDATE ON kit_instruction_selections
WHEN NEW.org_id IS NOT OLD.org_id
  OR NEW.automation_key IS NOT OLD.automation_key
  OR NEW.version IS NOT OLD.version + 1
  OR NEW.revision_id IS OLD.revision_id
  OR NOT EXISTS (SELECT 1 FROM kit_instruction_trials WHERE org_id = NEW.org_id AND automation_key = NEW.automation_key AND revision_id = NEW.revision_id AND outcome = 'succeeded')
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_selections: an activation moves to another tested revision under the next version');
END;
CREATE TRIGGER kit_instruction_selections_kept
BEFORE DELETE ON kit_instruction_selections
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_selections: nothing clears a selection');
END;
CREATE TABLE kit_instruction_defaults (
  org_id TEXT NOT NULL CHECK (typeof(org_id) = 'text' AND length(org_id) BETWEEN 1 AND 256 AND instr(org_id, char(0)) = 0),
  automation_key TEXT NOT NULL CHECK (length(automation_key) BETWEEN 1 AND 64 AND automation_key GLOB '[a-z]*' AND automation_key NOT GLOB '*[^a-z0-9._-]*'),
  version TEXT NOT NULL CHECK (typeof(version) = 'text' AND length(version) BETWEEN 1 AND 64 AND version NOT GLOB '*[^A-Za-z0-9._-]*'),
  content TEXT NOT NULL CHECK (typeof(content) = 'text' AND length(CAST(content AS BLOB)) BETWEEN 1 AND 16384),
  recorded_at INTEGER NOT NULL CHECK (typeof(recorded_at) = 'integer'),
  PRIMARY KEY (org_id, automation_key, version)
);
CREATE TRIGGER kit_instruction_defaults_immutable
BEFORE UPDATE ON kit_instruction_defaults
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_defaults: a recorded default version never changes');
END;
CREATE TRIGGER kit_instruction_defaults_kept
BEFORE DELETE ON kit_instruction_defaults
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_defaults: a recorded default version is never deleted');
END;
CREATE TABLE kit_instruction_pins (
  org_id TEXT NOT NULL CHECK (typeof(org_id) = 'text' AND length(org_id) BETWEEN 1 AND 256 AND instr(org_id, char(0)) = 0),
  automation_key TEXT NOT NULL CHECK (length(automation_key) BETWEEN 1 AND 64 AND automation_key GLOB '[a-z]*' AND automation_key NOT GLOB '*[^a-z0-9._-]*'),
  admission_key TEXT NOT NULL CHECK (typeof(admission_key) = 'text' AND length(admission_key) BETWEEN 1 AND 128 AND admission_key NOT GLOB '*[^ -~]*'),
  source TEXT NOT NULL CHECK (source IN ('revision', 'default')),
  revision_id TEXT,
  default_version TEXT,
  created_at INTEGER NOT NULL CHECK (typeof(created_at) = 'integer'),
  PRIMARY KEY (org_id, automation_key, admission_key),
  CHECK ((source = 'revision') = (revision_id IS NOT NULL)),
  CHECK ((source = 'default') = (default_version IS NOT NULL)),
  FOREIGN KEY (org_id, automation_key, revision_id) REFERENCES kit_instruction_revisions (org_id, automation_key, id),
  FOREIGN KEY (org_id, automation_key, default_version) REFERENCES kit_instruction_defaults (org_id, automation_key, version)
);
-- A pin names the Active revision at its insert or, only while none is active, a default version.
CREATE TRIGGER kit_instruction_pins_admit
BEFORE INSERT ON kit_instruction_pins
WHEN (NEW.source = 'revision' AND NOT EXISTS (SELECT 1 FROM kit_instruction_selections WHERE org_id = NEW.org_id AND automation_key = NEW.automation_key AND revision_id = NEW.revision_id))
  OR (NEW.source = 'default' AND EXISTS (SELECT 1 FROM kit_instruction_selections WHERE org_id = NEW.org_id AND automation_key = NEW.automation_key))
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_pins: a pin names the Active revision, or a default version while none is active');
END;
CREATE TRIGGER kit_instruction_pins_immutable
BEFORE UPDATE ON kit_instruction_pins
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_pins: a pin never changes');
END;
CREATE TRIGGER kit_instruction_pins_kept
BEFORE DELETE ON kit_instruction_pins
BEGIN
  SELECT RAISE(ABORT, 'kit_instruction_pins: a pin is never deleted');
END;
