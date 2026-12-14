---
title: 'ADR-0031 — Verified login addresses on one stable User'
status: accepted
normative: true
date: 2026-12-13
axial: false
related:
  - docs/kit/architecture/adr/0001-primary-axis-packages-compose-apps.md
  - docs/kit/architecture/adr/0002-session-hmac-interim-vs-better-auth.md
  - docs/kit/architecture/adr/0003-multi-tenant-rbac-modules.md
  - docs/kit/architecture/adr/0004-email-transport-cf-default.md
  - docs/kit/architecture/adr/0008-kit-schema-identity-product-compose.md
  - packages/auth
  - packages/email
  - 'go-silex/unkillable-kit#721'
  - 'go-silex/unkillable-kit#722'
summary: 'Verified login addresses on one stable User; the Kit owns proof and primary selection'
---

# ADR-0031 — Verified login addresses on one stable User

## Status

Accepted 2026-12-13. Binding on every change that implements login addresses. Only the schema set
and the read-only server checks ship; [Implementation state](#implementation-state) separates the
target from current behavior.

## Context

A person may control several email addresses, such as a work and a personal address. They need
to sign in to the same User through either one and to choose which one receives recovery mail,
without losing an existing way to sign in and without changing their Organization access.

Today a User has one address, `user.email`. The Kit owns everything that reads or writes it for
sign-in: User creation (password sign-up, magic-link sign-up, admitted Google Users), Google
account linking and password recovery, all in `@kit/auth`. A Product cannot keep an independent
address book for sign-in: the Kit's writers and lookups would ignore it, so uniqueness, the
recovery recipient and provider linking would drift from what the Kit enforces.

## Decision

### D1 — Placement and promotion basis

The capability lives in `@kit/auth` and the Kit schema catalog. It adds no package and no App
code path to sign-in.

[ADR-0001](./0001-primary-axis-packages-compose-apps.md) promotes a cross-cutting capability with
two call sites or an ADR. This record is that ADR for this one capability. It does not claim a
second deployed consumer; none exists.

The Kit owns identity, address proof, uniqueness, resolution at sign-in and primary selection.
Apps keep the UI, their recipient policy and every Organization decision: invitations,
memberships and Roles.

### D2 — Stable User and address states

The User is the stable identity of one human. No address operation changes its `id`, provider
Accounts, memberships, Roles, sessions or credential generation.

A login address is a normalized address (D3) held by one User in one of these states:

| State               | Holder                            | Sign-in                   | Verified control |
| ------------------- | --------------------------------- | ------------------------- | ---------------- |
| Primary, verified   | its User                          | yes                       | yes              |
| Primary, unverified | its User, reserved by the account | as today                  | no               |
| Secondary           | its User                          | yes, with the opt-in (D9) | always           |
| Pending request     | nobody                            | no                        | no               |

- Every User has exactly one primary, stored in `user.email` as today. `user.emailVerified`
  remains the verified flag of the primary.
- A secondary exists only after a completed proof (D4) and is always verified.
- A pending request confers nothing: no ownership, no reservation, no sign-in, no recovery and
  no invitation match.
- An unverified primary is reserved by its account: no other User may hold it, but holding it is
  not verified control. Adoption and every operation in this decision keep existing unverified
  Users unverified. The only writes of `emailVerified` here are a completed primary proof (D4)
  and promotion (D5), both `true` for an address whose control is proven.
- A User may request a secondary only while its primary is verified, so a User with a secondary
  always has a verified primary.
- The supported way for an unverified User to reach that state without losing a sign-in method
  is a primary proof (D4). The shipped flows that also verify a primary keep their behavior: a
  magic link to an unverified User removes its Accounts, including the password credential and
  any Google link, and ends its sessions; Google first sign-in verifies only a User with no
  Account and no session.

### D3 — Normalization and uniqueness

Normalization is `normalizeEmail` from `@kit/auth`: trim surrounding whitespace and lower-case the
whole address. It strips no dots or subaddress tags and applies no provider-specific folding. Two
addresses are the same when their normalized forms are equal.

The supported set is printable ASCII (U+0020 to U+007E) once surrounding whitespace, as
JavaScript `trim` defines it, is removed. The boundary is checked on the trimmed address before
lower-casing, so no character outside it folds into it. Nothing is transliterated, stripped of
accents or merged. The address store refuses any other address, and an existing primary outside
the set stops adoption (D9) without edits.

Uniqueness covers all three states:

1. A normalized address is the primary or a secondary of at most one User.
2. A User holds a normalized address at most once, never as both primary and secondary.
3. A User has at most one pending request; a new request supersedes it. Pending requests of
   different Users for the same address may coexist and none reserves it. Once any User holds the
   address, no other pending request for it can complete.
4. A request for an address its requester already holds is refused, except a primary proof of
   the requester's own unverified primary (D4).

The database enforces rules 1 and 2 in the statement or batch that writes, so they bind every
writer: password and magic-link sign-up, Google User creation, App provisioning, seeds and
promotion. Kit code may check first for a clear error, but the database is the authority. Of two
competing writers, one commits and the other fails without partial state. A write of a held
address is refused the way an existing primary is refused today. Nothing merges Users or picks a
silent winner.

Deleting a User follows the existing lifecycle and releases its addresses and pending request.

### D4 — Address proof

1. **Request.** The signed-in holder names an address. The Kit validates and normalizes it,
   refuses one the holder holds under verified control, records the pending request bound to the
   User and the normalized address, and sends a proof link to that address with the
   `address-proof` purpose (D8). The answer does not depend on whether another User holds the
   address; that is decided at completion.
2. **Token.** The proof token is high-entropy, single-use, valid for at most one hour, and stored
   as a verification identifier digest ([ADR-0002](./0002-session-hmac-interim-vs-better-auth.md)
   D8). Its link passes the token-link origin check before rendering and the log transport
   redacts it ([ADR-0004](./0004-email-transport-cf-default.md) D4).
3. **Proof.** The requesting User, signed in, confirms with an explicit `POST` carrying the token.
   Following the link with `GET` never consumes it. The Kit refuses an expired, consumed,
   superseded or mismatched proof (another User's session, another address) with one code that
   does not say which.
4. **Completion.** For a new address, consuming the proof and recording the verified secondary
   commit together. If any User holds the address at that moment, nothing is written and the
   proof fails. There is no transfer and no merge.
5. **Scope.** A completed proof grants nothing else: no session, no sign-in, no membership, no
   invitation acceptance and no change of primary.
6. **Send failure.** A refused or failed proof send records nothing verified and withdraws the
   request. The holder may retry within the limits of D8.
7. **Primary proof.** While the holder's primary is unverified, `request` accepts only that
   primary. Completion consumes the proof and sets `emailVerified` on the primary in one batch,
   conditioned on the address still being that User's unverified primary. It keeps every Account,
   including the password credential and any Google link, every session and the credential
   generation: the holder was already signed in to the User and has now proven the mailbox, so no
   unproven access carries over. It records no secondary and changes no primary.

### D5 — Primary selection

The holder promotes one of their verified secondaries. In one D1 batch, the Kit sets `user.email`
to the promoted address with `emailVerified` true, records the former primary as a verified
secondary of the same User and records the promoted address as the primary. Every committed state
has exactly one primary per User.

The batch is conditioned on the target still being a verified secondary of that User. If it is
not, after a concurrent promotion or a deletion, nothing is written. Concurrent promotions each
leave a consistent account; the last to commit decides the primary.

Promotion leaves the User, its Accounts and their provider ownership, memberships, Roles,
sessions and credential generation unchanged. The former primary remains a verified login
address (D7).

### D6 — Kit interface

The holder operations are Kit endpoints on the Better Auth mount, so the Kit throttle, origin
checks and session resolution apply ([ADR-0002](./0002-session-hmac-interim-vs-better-auth.md)
D5). They accept only the holder's own browser session. They refuse API keys, hosted MCP tokens
and any request under Impersonation or Organization representation
([ADR-0003](./0003-multi-tenant-rbac-modules.md) D15). Nobody manages another User's addresses.

| Operation          | Requires                              | Result                                                      |
| ------------------ | ------------------------------------- | ----------------------------------------------------------- |
| `list`             | holder session                        | own primary and its verified flag, secondaries, pending one |
| `request(address)` | fresh session (D4 items 1 and 7)      | pending request recorded and proof sent                     |
| `prove(token)`     | session of the requesting User        | verified secondary, or verified primary (D4)                |
| `promote(address)` | fresh session, own verified secondary | primary changed (D5)                                        |

A fresh session is Better Auth's session freshness (`session.freshAge`). A stale session gets
`SESSION_NOT_FRESH` and must sign in again.

The server checks are functions over the App's D1. They are neither HTTP routes nor a directory:

| Check                               | Answers                                                  | Used for              |
| ----------------------------------- | -------------------------------------------------------- | --------------------- |
| `findLoginAddressHolder(address)`   | holding User, primary or secondary, verified or reserved | provisioning          |
| `userLoginAddress(userId, address)` | whether that User holds it, and in which state           | invitation acceptance |

The App decides what an answer means. Before provisioning, it learns whether any User holds the
address. At invitation acceptance, it decides whether a verified secondary may accept. An
unverified primary is reserved, not verified control, and a pending request is never held.

There is no generic identity override. No operation attaches an address without proof, moves an
address between Users, sets another User's primary or resolves an address to a chosen User.
Provisioning still creates a User with a primary, under D3. A direct App write to `user.email`
remains subject to D3, never creates or verifies a secondary and is not a supported way to change
a primary.

Operation and check names are contract vocabulary: the implementing change fixes their exported
spelling, routes and response shapes in the `@kit/auth` README. The refusal codes are stable:

| Code                        | When                                                             |
| --------------------------- | ---------------------------------------------------------------- |
| `PRIMARY_NOT_VERIFIED`      | `request` for another address while the primary is unverified    |
| `ADDRESS_INVALID`           | the address is not syntactically valid                           |
| `ADDRESS_ALREADY_HELD`      | `request` for an address the holder holds under verified control |
| `ADDRESS_PROOF_SEND_FAILED` | the proof send was refused or failed; nothing is recorded        |
| `ADDRESS_PROOF_INVALID`     | expired, consumed, superseded or mismatched proof                |
| `ADDRESS_UNAVAILABLE`       | another User held the address when the proof completed           |
| `ADDRESS_NOT_SECONDARY`     | the promotion target is not a verified secondary of the holder   |

The throttle's HTTP 429 and Better Auth's `SESSION_NOT_FRESH` keep their meaning.

### D7 — Sign-in, recovery and Google

With the opt-in on, the Kit's Better Auth composition resolves a verified secondary to its User
in the lookups of password sign-in, magic-link sign-in and password reset, including the Kit's own
checks on those paths. Google keeps the rules below. No App rewrites the request, and there is no
second session mechanism.

| Flow                      | Through the primary            | Through a verified secondary                                   |
| ------------------------- | ------------------------------ | -------------------------------------------------------------- |
| Password sign-in          | as today                       | signs in the same User with its password                       |
| Magic link                | link to that address, as today | link to that secondary; signs in the same User                 |
| Password reset            | mail to the primary            | mail to the current verified primary only                      |
| Password sign-up          | refused as an existing address | refused as an existing address                                 |
| Google, Account linked    | as today                       | admitted if the Google email is a verified address of its User |
| Google, no Account linked | first-time linking as today    | refused with `account_not_linked`; no User created             |

A pending request adds nothing to any lookup and never hides the User that holds the address: a
held primary under primary proof keeps signing in and recovering as before. An address that is
only pending is unknown in every flow. An address held by another User never resolves to the
requester.

Policies the Kit preserves:

- **Sign-up.** Public sign-up stays off by default. A held address never creates a User: password
  sign-up refuses it, and a magic link for it signs in its holder. Only an unknown address can
  take the magic-link sign-up branch. With sign-up on, an address that is only pending behaves as
  any unknown address and D3 decides who holds it.
- **Password mode.** `DISABLE_PASSWORD_AUTH` turns password sign-in and reset off for every
  address.
- **Account state.** A disabled User cannot sign in through any address. Sessions, recovery and
  the session credential generation follow the existing account rules.
- **Unverified primary.** Its existing sign-in checks, Google linking rules and magic-link
  verification are unchanged. Primary proof (D4) is the added path that keeps its sign-in methods.
- **Google.** Modes, allowed domains, `hd` and `email_verified` checks, `google.admit` and
  redirect-only rules are unchanged. `google.admit` runs only for an address no User holds.
  First-time linking matches the primary only.
- **No side effects.** Signing in never changes the primary.

**Previous primary after a switch.** It stays a verified secondary of the same User. Password
sign-in, magic links and a Google Account linked while it was primary keep reaching that User.
`google_email_mismatch` remains for a linked Google identity whose email is not a verified
address of its User. Reset mail goes to the new primary. A reset link already sent to the former
primary stays valid until it expires; it grants nothing that address does not already grant.

The session and `/api/me` report the primary. The OpenID provider's `email` claim is the primary
and changes after a promotion under the same `sub`.

### D8 — Mail purposes and transport restrictions

With the opt-in on, the Kit tags two kinds of auth mail with a purpose. The operation sets it,
never caller input:

| Purpose         | Recipient                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------ |
| `address-proof` | the address that the signed-in holder requested (D4), including its own unverified primary |
| `recovery`      | a password reset sent to the User's current verified primary                               |

Every other send is ordinary: magic links, a reset to an unverified primary, invitations,
welcome mail, notifications and App mail.

**Transport restrictions never read the purpose.** The recipient allowlist, the From pin, the
staging subject prefix and required staging allowlist
([ADR-0004](./0004-email-transport-cf-default.md) D6), the token-link origin check and log
redaction (ADR-0004 D4) apply to both purposes exactly as to ordinary mail. A refused recipient
fails closed: no proof is recorded and the reset is not sent elsewhere.

**App policy.** The purpose reaches the App's `EmailPort` with the send. An App may apply a
distinct recipient policy to these two purposes, above the configured transport and never instead
of it. A port that ignores the purpose treats both as ordinary mail. The purpose policy cannot
widen anything else: ordinary sends carry no purpose, so the App's ordinary recipient policy still
governs them, and sign-up, magic links, invitations and `google.admit` never consult the purpose
policy. A recipient accepted for a proof send is not thereby admitted to sign up, to Google sign-in
or to an invitation.

**Rate limits.** Both purposes are rate-limited by Kit constants, documented in the
[auth abuse runbook](../../auth-abuse-response.md) and no looser than the existing e-mail budget:

- `request` names an address: the Kit lists it in the e-mail bucket. It also spends the session
  bucket and a per-holder proof budget that bounds sends across addresses.
- A reset request spends the entered address's e-mail budget, as today. A `recovery` send also
  spends its recipient's budget, so requests through several addresses of one User share one
  budget toward the primary.
- `prove` and `promote` spend the session bucket.

**Renderers.** `emailConfig.render` keeps its two kinds. A recovery mail is the existing
`reset-password` kind addressed to the primary. The proof mail uses the Kit default template
unless the App supplies a dedicated renderer with the opt-in; an existing renderer never receives
an unknown kind.

### D9 — Opt-in and adoption order

The feature is off by default. One explicit factory opt-in enables the complete lifecycle of
D4–D8 together. There is no partial activation: no resolution without proof and promotion, and no
management without resolution. The opt-in refuses construction without `emailPort` and
`emailConfig`.

Implementing changes may land before the opt-in exists, inert: schema and read-only server checks
may ship first and report primaries only. Endpoints, resolution and purpose tags exist only
behind the opt-in, in the release that ships the whole lifecycle.

The schema is a new opt-in schema set in the catalog, not part of `core`
([ADR-0008](./0008-kit-schema-identity-product-compose.md) D4). A Deployment that never adopts the
feature syncs nothing new.

Adoption order for a Deployment:

1. **Check collisions.** Run the Kit's read-only check for existing primaries that normalize to
   the same address or fall outside the D3 supported set. A conflict stops adoption and names the
   User ids concerned, not their addresses; a counts-only form names neither. The Kit neither
   merges Users, chooses a winner nor edits an address; the operator resolves them through the
   App's own process and checks again. The migration runs the same check first and fails as a
   whole if a conflict remains.
2. **Apply the schema.** Sync the set and apply it to the Deployment's D1 before deploying code
   that reads it. It reserves every existing primary for its User, keeps every `emailVerified`
   value, adds no secondary and edits no applied migration.
3. **Deploy.** Deploy the Kit version to every Worker that shares the auth D1, with the opt-in
   off. Database enforcement keeps Workers still on the previous version within D3.
4. **Verify routing.** Confirm that every such Worker serves the new version.
5. **Enable.** Turn the opt-in on for every Better Auth mount of the Deployment together, then
   ship the App UI. A mount left off fails safe, because secondaries are unknown there and D3
   still refuses duplicates, but sign-in through a secondary then depends on the mount.

Unverified Users remain single-address after adoption. Their holders verify the primary through a
primary proof (D4) before adding a secondary; the App should offer that step rather than a magic
link, which would remove the User's other sign-in methods.

Turning the opt-in off stops management, secondary resolution and purpose tags. Every address
and the uniqueness rules stay. Users sign in through their primary; a Google Account whose email
is now a secondary gets `google_email_mismatch` until the opt-in returns.

### D10 — Failure behavior

- **Fail closed.** With the opt-in on, an unreadable or missing address store refuses the
  operation or the sign-in. It never treats the address as unknown, so it never creates a User.
- **Server checks** throw on a store failure. An App must not read a failure as "free".
- **No partial state.** A refused send records nothing verified. A failed proof or promotion
  writes nothing, and a competing proof or promotion loses without partial state.
- **No leaks.** Errors and logs carry stable codes and User ids, never an address, token or link.

### D11 — Proof obligations

Implementing changes prove their behavior on synthetic addresses with a recording mail port and
synthetic Google fixtures, without a real identity, provider call or send:

- fresh and upgraded synthetic stores, a normalized collision that stops adoption and an
  unverified User that stays unverified;
- a primary proof that verifies an unverified User and keeps its password credential, Google link
  and sessions;
- competing requests, proofs and promotions, and each D3 writer;
- expiry, replay, supersession, mismatch, send failure and every rate limit;
- the real Kit mount with two verified addresses: the same User id through password sign-in and
  magic link on both, sign-up on and off, password mode off and a disabled User;
- a reset through each address reaching only the current primary, before and after a promotion;
- an existing Google Account after a switch, an unlinked secondary and another User's address;
- a single-address consumer with the opt-in off, unchanged;
- the staging allowlist and From pin refusing a proof send.

Behavioral tests do not prove a deployment.

## Compatibility

| ADR                                                       | Effect                                                                     |
| --------------------------------------------------------- | -------------------------------------------------------------------------- |
| [ADR-0001](./0001-primary-axis-packages-compose-apps.md)  | This record is the promotion basis; no new package                         |
| [ADR-0002](./0002-session-hmac-interim-vs-better-auth.md) | Better Auth stays the only session stack; D4, D5 and D8 apply unchanged    |
| [ADR-0003](./0003-multi-tenant-rbac-modules.md)           | User and memberships unchanged; D11 keys and D15 delegations cannot manage |
| [ADR-0004](./0004-email-transport-cf-default.md)          | Transport matrix, D4 and D6 unchanged and blind to purposes                |
| [ADR-0008](./0008-kit-schema-identity-product-compose.md) | New opt-in set and module ids; no applied file edited                      |
| [ADR-0025](./0025-request-authorization-snapshot.md)      | The snapshot admits the same User id; addresses change no authority        |
| [ADR-0026](./0026-request-authorization-kit-core.md)      | Authorization core unchanged; Product policy still follows admission       |

ADR-0003 D10 invitations stay bound to the invitation address. An App that accepts through a
verified secondary does so through the D6 check, never through an unverified primary or a pending
request.

## Implementation state

This record is the target. At acceptance, the Kit ships:

- one address per User in `user.email`, unique as stored, without a normalized constraint in the
  database;
- Better Auth lookups by that column for password sign-in, magic links and resets, with password
  reset mail sent to `user.email`;
- Google sign-in that refuses an existing User whose address differs from the verified Google
  email (`google_email_mismatch`), and first-time linking by that address;
- Better Auth's change-email route not enabled, and no verification e-mail configured;
- magic-link verification of an unverified User that removes its Accounts and sessions before
  setting `emailVerified` (Better Auth);
- no secondary, pending request, proof, promotion, server check, purpose tag, schema set or opt-in.

go-silex/unkillable-kit#723 adds the opt-in `login_addresses` schema set, which enforces D3 rules
1 and 2 and the supported set in the database for every writer, and the read-only server checks
of D6. Apart from that constraint, where a Deployment applies the set, and those checks, the items
above still hold: no Kit code writes a secondary yet. The Example App adopts the set and uses the
checks to find an existing User before provisioning or inviting; a match grants no authority.

go-silex/unkillable-kit#724 adds the `login_address_requests` module, proof mail with the
`address-proof` purpose, and the holder operations list, request and prove, composed only
internally. There is no public opt-in, resolution or promotion yet. The `@kit/auth` README
documents the operations as not yet activatable.

go-silex/unkillable-kit#725 adds the D7 resolution of password sign-in, password sign-up,
magic-link verification and password reset, and the D8 `recovery` purpose with its budget, to the
Kit's internal Better Auth composition. No public option enables them before the opt-in (D9), so
every mount still signs in and recovers through the primary only. A reset reserves its User, while
its recipient is the primary, until the port returns. The internal guard over those reservations
is for the primary change of go-silex/unkillable-kit#726, which must commit under it; until then
no Kit operation changes a primary.

The `@kit/auth` README documents only shipped behavior and gains each part when it ships.

## Known limits

- **No removal.** This decision neither releases nor transfers a verified address; a later
  amendment decides removal. While magic links are on, whoever controls any verified address's
  mailbox can sign in. Disabling the User is the containment.
- **Login-CSRF chain.** The ADR-0002 D8 magic-link residual can sign a victim into an attacker's
  account. A victim who then confirms a proof for their own address there attaches it to the
  attacker's User. The confirmation page must show the primary of the receiving account; the Kit
  cannot stop a victim from confirming.
- **Stolen fresh session.** A thief holding a fresh session can add and promote an address they
  control and so redirect recovery, as with any address change. Freshness bounds the window. An
  App may notify the former primary with ordinary mail.
- **Unsolicited proof.** A proof sent to an address another User holds can never complete; its
  recipient gets one unsolicited message, bounded by the e-mail budget.
- **Timing.** The `request` response time is not claimed constant, as for lookups in ADR-0002 D6.
- **OpenID relying parties** that key on `email` rather than `sub` see a new address after
  promotion.
- **Aliases.** Normalization does not fold provider aliases; two aliases of one mailbox are two
  addresses.
- **ASCII only.** Internationalized addresses are outside the supported set. A Deployment holding
  one cannot adopt until its App resolves that User; widening the set needs an amendment with a
  Unicode-aware normalization.

## Alternatives rejected

**Product-side sign-in rewrite.** An App would map an entered address to the primary before the
Kit sees it. That sends caller input around the Better Auth mount (ADR-0002 D5), charges throttle
budgets to the wrong address and binds none of the Kit's writers: sign-up, Google User creation
and provisioning would ignore the Product's address book, so uniqueness and the recovery
recipient would drift, and Google sign-in through a former primary would still fail.

**Accounts merged by email.** Each address would get its own User, joined or merged later.
Merging changes User ids, memberships, Roles and audit attribution, needs a winner and cannot be
undone. Because the Kit allows pre-created unverified Users, matching by address alone would let
one account absorb another that its holder never proved.

**Better Auth change-email.** It replaces the address: the former primary stops signing in and
its Google Account fails with `google_email_mismatch`.

**Secondaries as provider Accounts.** Provider ownership and address ownership would share one
table, and Google linking rules would start reading addresses.

**A new `@kit/*` package.** User creation, linking and recovery live in `@kit/auth`; a separate
package would have to hook its internals.

## Related

- [ADR-0001](./0001-primary-axis-packages-compose-apps.md) ·
  [ADR-0002](./0002-session-hmac-interim-vs-better-auth.md) ·
  [ADR-0003](./0003-multi-tenant-rbac-modules.md) ·
  [ADR-0004](./0004-email-transport-cf-default.md) ·
  [ADR-0008](./0008-kit-schema-identity-product-compose.md)
- go-silex/unkillable-kit#721 (target) · go-silex/unkillable-kit#722 (this decision)
- `packages/auth` · `packages/email` · [auth abuse runbook](../../auth-abuse-response.md)
