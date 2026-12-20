# C04 · The activity log names a list customer

**Goal:** every activity row about a list customer, or about a call that is a list
customer's, fills `activity_log.list_customer_id` - from the shared writer and from
every statement that copies a call's party into its record.

**Why:** rule 6 of `CALL-LISTS.md`: every action recorded, naming the list
customer, so the customer's history (C22) reads it back. The review of 2026-12-14
found nothing would write the column early enough: `recordActivity` and
`activityInsertSql` (`backend/src/db/activity.ts`) have five fixed columns, the
latter used positionally across the code, and the statements that record a call's end
copy only `lead_id` from the `calls` row - so a list call's end would be recorded
naming nobody.

**Depends on:** C01, C02 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** with no
list call in the table every row written is as today.

## Build

- `backend/src/core/activity.ts`: `ActivityEntry.listCustomerId?: number | null`.
- `backend/src/db/activity.ts`: `recordActivity` writes it;
  `activityInsertWithCustomerSql` (new) - the six columns, `list_customer_id` last -
  beside `activityInsertSql`, which stays as it is for its callers.
- Every writer that reads a `calls` row writes `c.list_customer_id` through the new
  fragment:
  - `call.ended` and `call.missed` in `finishCall` and `call.answered_by`
    (`backend/src/db/calls.ts`);
  - `call.ended` in `failAutomatedCall` and `call.held` (`backend/src/db/auto-calls.ts`);
  - `call.ended` in `closeUnplacedCalls` (`backend/src/db/auto-dial.ts`);
  - `call.recorded`, `call.transcribed` and `call.transcript_failed`
    (`backend/src/db/transcripts.ts`);
  - `dnc.blocked` (`blockNumber`, `backend/src/db/dnc.ts`): it finds its lead by
    phone; a caller may pass the list customer (C24's Remove).
- A comment on `activityInsertSql` saying when to use which.

## Done when

- [x] `backend/scripts/activity-live-check.ts`: `recordActivity` with and without a
      list customer; `blockNumber` with a list customer names it.
- [x] `backend/scripts/calls-live-check.ts` (it holds the transcripts' checks too),
      `auto-calls-live-check.ts` and `auto-dial-live-check.ts`: each writer above,
      run on a seeded list call, records the list customer and no lead; the same
      writer on a lead's call records as before.

## Tests

Live checks: every change is a statement.

## Docs to update in the same commit

`docs/AUDIT.md` (the column: who writes it), `docs/SCHEMA.md`
(`activity_log.list_customer_id`: its writers), `docs/CALL-LISTS.md`.

## Not in this ticket

The list actions themselves - each ticket adds its own.

## As built

2026-12-15. As the ticket, and:

- **`blockNumber`** takes the list customer as a fifth, optional argument after the
  actor; a lead holding the same number is still named beside it. Its unit tests in
  `api/__tests__/webhooks.test.ts`, which read the statement's values, expect the
  new fourth value, none.
- **`finishCall`'s callback records** (`callback.booked`, `callback.done`) write
  none in the sixth column: a callback is a lead's.
- **`activityInsertSql`** is still used by every statement whose record is about a
  lead alone; `db/calls.ts`, `db/auto-calls.ts`, `db/auto-dial.ts` and
  `db/transcripts.ts` no longer import it.
- **Checks beyond the ticket:** `calls-live-check` and `auto-calls-live-check` read
  every `call.*` record against its call - its lead and list customer exactly the
  call's - so a lead's call is proved to record as before across both checks;
  `auto-dial-live-check` the same for `call.ended`.
- **Proved:** `activity-live-check` 85, `calls-live-check` 167, `auto-calls-live-check`
  177, `auto-dial-live-check` 116; the new checks run on the code before the change
  fail - 3 in `calls`, 2 in `activity` - and pass after. Every live and upgrade check
  passes.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
