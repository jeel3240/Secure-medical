# F01 · The permissions list

**Goal:** Every phone the app holds has its permissions - call, text - each with
where it came from and when, written in the same transaction as the event that
gives it, and readable by one shared piece of SQL and one pure rule.

**Why:** Jeel, 2026-12-26: "what happen if we add into our column consent: to store
which we have permission call or text?" - EZ Texting leads call and text, an
uploaded list call, a list customer's 2 text, someone who called us call. The client
decided that only SMS leads are texted. Today nothing records it: every send checks
only the DNC list (`ezt-client.ts` `sendMessage`), so a new caller is texted.

**Depends on:** - · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** a migration
that fills in rows; nothing reads them until F02 and F04. Its upgrade check proves
every lead, list customer and pressed 2 has its permissions.

## Build

- Migration (next number): `contact_permissions` - `phone` (E.164, the check other
  tables use), `kind` (`call`, `text`), `source` (`ezt_arrival`, `list_upload`,
  `pressed_2`, `called_us`), the `arrival_id`, `list_customer_id` or `call_id` it
  came from (each a foreign key; the one that matches the source required), and
  `granted_at`. A trigger refuses UPDATE and DELETE: add-only (as
  `list_customers_file_kept`, 047). An index on (`phone`, `kind`).
- The same migration fills it in, each grant with its event's own time: every
  `bucket_arrivals` row - `called_in` gives `call`, any other source `call` and
  `text`; every `list_customers` row with a phone - `call`; every list call whose
  key was 2 (`calls.key_pressed = '2'`) - `text`.
- `backend/src/core/permissions.ts` (new): `mayText(grants, onDnc)` and
  `mayCall(grants, onDnc)` - the DNC list overrides both.
- `backend/src/db/permissions.ts` (new): `grantPermission(q, ...)`,
  `permissionsOf(q, phone)`, and `MAY_TEXT_SQL(phoneExpr)` and
  `MAY_CALL_SQL(phoneExpr)` - the shared pieces later tickets put in their queries.
- The writers, each inside the transaction it already has:
  - `backend/src/db/arrivals.ts` `recordArrival`: the arrival's grants by its source,
    the lead's phone read in the same statement - EZ Texting through `takeIn`, a new
    caller through `startIncomingCall`;
  - `backend/src/db/call-lists.ts` `createList`: `call` for each customer with a
    phone;
  - `backend/src/db/auto-calls.ts` `listCallResult` with key 2: `text`, before
    `sendFormText` sends the form's link.
- No `activity_log` row of its own: each grant is part of an action already recorded
  in that transaction - the arrival, the upload, the 2 (`AUDIT.md`).
- `backend/scripts/seed.ts` and the e2e's seeding (`backend/scripts/end-to-end.ts`):
  their leads and lists get grants through the same writers.

## Done when

- [x] `core/permissions.test.ts`: text needs a text grant, call a call grant; the
      DNC list says no to both.
- [x] `backend/scripts/permissions-live-check.ts` (new, in `live-checks.sh`): an EZ
      Texting arrival grants call and text; a new caller call only; a list upload
      call for every customer with a phone; a 2 text; UPDATE and DELETE refused;
      `MAY_TEXT_SQL` and `MAY_CALL_SQL` agree with the pure rule.
- [x] `backend/scripts/permissions-upgrade-check.ts` (new): over the database
      before it, every lead with an arrival, every list customer with a phone and
      every pressed 2 has its grants; nothing else changes.
- [x] `npm run e2e`: the leads and the list it makes have their grants.

## Tests

The rule's unit tests; the live check for the writers and the shared SQL; the
upgrade check for the fill; the e2e.

## Docs to update in the same commit

- `docs/PERMISSIONS.md` (new, from `docs/templates/AREA.md`): who may be texted or
  called, where each grant comes from, the rule; its row in `docs/README.md`.
  `MISSED-CALLS.md`, "Who may be texted or called", then points to it.
- `docs/SCHEMA.md`, `docs/AUDIT.md` (grants are part of recorded actions),
  `docs/TESTING.md`, `docs/WORKFLOW.md` (the migration), `docs/DEPLOY.md`.
- `docs/POLLER.md`, `docs/CALL-LISTS.md`, `docs/PAY-PER-CALL.md`: one line each - the
  grant their event writes.

## Not in this ticket

Using the grants: texts in F02 and F03, automated calls in F04. A grant from an
agent's words ("they said we may text them"): not asked for.

## As built

2026-12-26. As the ticket, with these differences:

- **The SQL pieces are functions named as the code names them:** `mayTextSql(phone)`
  and `mayCallSql(phone)`, not `MAY_TEXT_SQL` - as `promisedCallbackDue` and
  `pastExpirySql` are. F02, F04 and F25 name them so.
- **`recordArrival` writes its grants in the same statement** as the arrival, so no
  caller can write one without the other.
- **The seeds grant as the app does:** `seedListCustomer` a call, `seedListCall` a
  text for a 2 - so the checks' list customers stand as uploaded ones do.
- **`permissionsOf` returns the grants oldest first**, with source and time - what
  the checks and later the screens read.
- **A number on two rows of a list has a grant for each row**: each is a customer.

Proved by:
- `core/permissions.test.ts` (5);
- `permissions-live-check` (14) - seen to fail on the writers before: no grant
  from an arrival, an upload or a 2;
- `permissions-upgrade-check` (8);
- the backend at 2,621, lint, types; every live check (57); the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
