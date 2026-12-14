# C08 · Who is due

**Goal:** the app knows which list customers may be called now, in order, and turns
each ended call into the customer's tries, next due time and result - stopping a
customer found on the DNC list or among the leads.

**Why:** `CALL-LISTS.md`, "Tries" and "Set aside"; Jeel, 2026-12-14: five tries, one
a day, the next day's call only within the calling hours; the DNC list and the leads
checked again before every call.

**Depends on:** C02, C06 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/core/list-tries.ts` (new), pure:
  - `nextTryAt(triedAt, hours)` - the start of the calling hours on the next calling
    day after `triedAt`, in `hours.timeZone` (`readCallHours`'s shape,
    `DEFAULT_CALL_HOURS` in `core/auto-dial.ts`);
  - `afterTry({ tries, max, scriptResult, keyPressed, triedAt, hours })` - the new
    `tries`, `nextTryAt` and `result`: `transferred` is `reached`; key 9 is
    `pressed_nine`; `not_placed` does not count; anything else counts, and the last
    try's is `not_reached`.
- `backend/src/db/call-script.ts`: `readListCallTries(q)` and
  `DEFAULT_LIST_CALL_TRIES` - a whole number from 1 to 10, else 5
  (`readCallsPerPerson`'s pattern).
- `backend/src/db/list-dial.ts` (new):
  - `listCustomersToCall(limit)` - customers of lists `calling`, not set aside, with
    no result, fewer tries than the setting, `next_try_at` empty or past, no call
    under way, the phone on no live `dnc_list` row and no lead's, and outside
    production a test number (`mayRing`, `backend/src/auto-calls-settings.ts`);
    ordered by the list's `started_at`, the list, `tries`, `row_number`; on
    `list_customers_due_idx`.
  - `stillDueListCustomer(id)` - the same for one.
  - `settleListTry(client, callId)` - in the caller's transaction, the customer's row
    locked: `afterTry` written; `list_customer.settled` with `callId`, `tries`,
    `result` and `nextTryAt`.
  - `stopListCustomer(client, id, why)` - `stopped_dnc` or `stopped_lead`;
    `list_customer.stopped` with `why`.
- `backend/src/core/activity.ts`: `list_customer.settled`, `list_customer.stopped`.

## Done when

- [ ] `backend/src/core/list-tries.test.ts` (new): `nextTryAt` from a Monday, a
      Friday (to Monday), after the hours, in America/Phoenix and in a zone with
      daylight saving; `afterTry` for every `script_result`, key 9, the last try,
      `not_placed`, the setting at 3.
- [ ] `backend/scripts/list-dial-live-check.ts` (new): each reason a customer is not
      due, one at a time; the order across two lists; a customer whose number goes on
      the DNC list, or who becomes a lead, is left out; `settleListTry` and
      `stopListCustomer` write and record in one transaction; the pick reads
      `list_customers_due_idx` (`EXPLAIN`).

## Tests

Unit tests for the rules, the live check for the SQL.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("Tries"), `docs/AUDIT.md` (the two actions),
`docs/SCHEMA.md` (`list_call_tries`: what reads it).

## Not in this ticket

Placing the call (C09); when a call settles (C10).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
