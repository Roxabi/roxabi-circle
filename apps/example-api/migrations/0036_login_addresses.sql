-- Verified login addresses (ADR-0031): opt-in `login_addresses` set. One row per held address:
-- every User's primary, mirrored from user.email, and its verified secondaries. The normalized
-- address is the primary key, so each address has at most one holder whatever the writer.
-- Supported set (ADR-0031 D3): printable ASCII once surrounding JavaScript whitespace is trimmed,
-- checked before lower-casing; nothing is transliterated. GLOB stops at NUL, so NUL is checked
-- apart. Adoption verifies, merges, promotes and edits nothing: the preflight below is the
-- read-only check of the @kit/auth README, and any normalized collision or unsupported primary
-- fails the whole file before anything is created.
CREATE TABLE _kit_login_address_preflight (
  colliding_users INTEGER NOT NULL CHECK (colliding_users = 0),
  unsupported_users INTEGER NOT NULL CHECK (unsupported_users = 0)
);
WITH trimmed AS (
  SELECT trim(email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) AS address
  FROM "user"
)
INSERT INTO _kit_login_address_preflight (colliding_users, unsupported_users)
SELECT
  (SELECT coalesce(sum(users), 0) FROM (SELECT count(*) AS users FROM trimmed GROUP BY lower(address) HAVING count(*) > 1)),
  (SELECT count(*) FROM trimmed WHERE (address GLOB '*[^ -~]*' OR instr(address, char(0)) > 0));
DROP TABLE _kit_login_address_preflight;

CREATE TABLE login_address (
  address TEXT PRIMARY KEY NOT NULL CONSTRAINT login_address_normalized CHECK (
    NOT (address GLOB '*[^ -~]*' OR instr(address, char(0)) > 0)
    AND address = lower(trim(address, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
  ),
  user_id TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('primary', 'secondary')),
  created_at INTEGER NOT NULL DEFAULT (CAST(ROUND(unixepoch('subsec') * 1000) AS INTEGER))
);
CREATE UNIQUE INDEX login_address_primary_uidx ON login_address (user_id) WHERE kind = 'primary';
CREATE INDEX login_address_user_id_idx ON login_address (user_id);

-- A statement's conflict policy (OR IGNORE, OR REPLACE, OR FAIL, upsert) also governs its trigger
-- bodies. So the BEFORE triggers act while "user" is still untouched. When another User holds the
-- address, they record that in this guard, then claim the address under another spelling, which
-- its key refuses with a UNIQUE error; the same spelling already meets the user.email key, as
-- without the set. A policy that skips or replaces either conflict leaves the guard, and the
-- AFTER trigger fails the whole statement. Each claim clears the guard first.
CREATE TABLE login_address_guard (user_id TEXT NOT NULL);

INSERT INTO login_address (address, user_id, kind)
SELECT lower(trim(email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279))), id, 'primary'
FROM "user";

CREATE TRIGGER login_address_user_insert_claim
BEFORE INSERT ON "user"
BEGIN
  SELECT RAISE(ABORT, 'login_address: address outside printable ASCII')
  WHERE (trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) GLOB '*[^ -~]*' OR instr(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)), char(0)) > 0);
  DELETE FROM login_address_guard;
  INSERT INTO login_address_guard (user_id)
  SELECT NEW.id FROM login_address
  WHERE address = lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
    AND user_id <> NEW.id;
  INSERT INTO login_address (address, user_id, kind)
  SELECT address, NEW.id, 'secondary' FROM login_address
  WHERE address = lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
    AND user_id <> NEW.id
    AND NOT EXISTS (SELECT 1 FROM "user" WHERE email = NEW.email AND id <> NEW.id);
END;

CREATE TRIGGER login_address_user_insert
AFTER INSERT ON "user"
BEGIN
  INSERT INTO login_address (address, user_id, kind)
  VALUES (lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279))), NEW.id, 'primary');
  SELECT RAISE(ABORT, 'login_address: address held by another User')
  WHERE EXISTS (SELECT 1 FROM login_address_guard WHERE user_id = NEW.id);
END;

CREATE TRIGGER login_address_user_email_claim
BEFORE UPDATE OF email ON "user"
WHEN (trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) GLOB '*[^ -~]*' OR instr(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)), char(0)) > 0)
  OR lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
    IS NOT lower(trim(OLD.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
BEGIN
  SELECT RAISE(ABORT, 'login_address: address outside printable ASCII')
  WHERE (trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) GLOB '*[^ -~]*' OR instr(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)), char(0)) > 0);
  DELETE FROM login_address_guard;
  INSERT INTO login_address_guard (user_id)
  SELECT NEW.id FROM login_address
  WHERE address = lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
    AND user_id <> NEW.id;
  INSERT INTO login_address (address, user_id, kind)
  SELECT address, NEW.id, 'secondary' FROM login_address
  WHERE address = lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
    AND user_id <> NEW.id
    AND NOT EXISTS (SELECT 1 FROM "user" WHERE email = NEW.email AND id <> NEW.id);
END;

-- A new primary releases the former one. An address the same User holds as a secondary becomes the
-- primary; promotion (ADR-0031 D5) records the former primary as a secondary in the same batch.
CREATE TRIGGER login_address_user_email_update
AFTER UPDATE OF email ON "user"
WHEN lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
  IS NOT lower(trim(OLD.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)))
BEGIN
  DELETE FROM login_address
  WHERE user_id = NEW.id
    AND (kind = 'primary' OR address = lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279))));
  INSERT INTO login_address (address, user_id, kind)
  VALUES (lower(trim(NEW.email, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279))), NEW.id, 'primary');
  SELECT RAISE(ABORT, 'login_address: address held by another User')
  WHERE EXISTS (SELECT 1 FROM login_address_guard WHERE user_id = NEW.id);
END;
