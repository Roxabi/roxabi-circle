-- Pending login address requests (ADR-0031 D3 rule 3, D4): second module of the opt-in
-- `login_addresses` set. At most one request per User; a new request replaces it. A request is
-- bound to the requesting User, the normalized address and the digest of its single-use proof
-- token (ADR-0002 D8). It holds, reserves and verifies nothing: `login_address` and `user` change
-- only when a proof completes. `kind` is fixed at the request: `primary` proves the User's own
-- unverified primary, `secondary` adds a verified secondary. Deleting a User releases its request.
CREATE TABLE login_address_request (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
  address TEXT NOT NULL CONSTRAINT login_address_request_normalized CHECK (
    NOT (address GLOB '*[^!-~]*' OR instr(address, char(0)) > 0) AND address = lower(address)
  ),
  kind TEXT NOT NULL CHECK (kind IN ('primary', 'secondary')),
  proof TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (CAST(ROUND(unixepoch('subsec') * 1000) AS INTEGER))
);
