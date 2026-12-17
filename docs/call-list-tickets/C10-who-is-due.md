# C10 · Who is due

**Goal:** the app knows which list customers may be called now, in order; stops
those no longer due; and turns each ended call into the customer's tries, next due
time and result - exactly once a call.

**Why:** `CALL-LISTS.md`, "Tries" and "Set aside"; Jeel, 2026-12-14: five tries, one
a day, the next day's call only within the calling hours; the DNC list and the leads
checked again before every call. The review of 2026-12-14 found:

- a customer the pick leaves out - now DNC, now a lead, out of tries - would never
  get a result, so the list would never be done;
- a try settled from two paths would count twice;
- a customer whose call Twilio never places would be picked again every look.

**Depends on:** C02, C04, C08 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:**
none - nothing calls it until C11.

## Build

- `backend/src/core/list-tries.ts` (new), pure:
  - `nextTryAt(triedAt, hours)` - the start of the calling hours on the next calling
    day after `triedAt`, in `hours.timeZone` (`readCallHours`'s shape,
    `DEFAULT_CALL_HOURS` in `core/auto-dial.ts`);
  - `afterTry({ tries, notPlaced, max, scriptResult, keyPressed, triedAt, hours })` -
    the new `tries`, `notPlaced`, `nextTryAt` and `result`: `transferred` is
    `reached`; key 2 is `form_sent`; `not_placed` adds to `notPlaced` and is due
    again at once, until the third in a row (`NOT_PLACED_LIMIT`), which counts as a
    try; any other result counts and sets `notPlaced` back to 0; the last try's is
    `not_reached`; a `script_result` still empty counts as `unanswered`; a result
    already final - `form_filled` or a `stopped_*` - is kept as it is.
- `NOT_PLACED_LIMIT` moves from `backend/src/db/auto-calls.ts` to
  `backend/src/core/auto-dial.ts`, and `db/auto-calls.ts` imports it from there:
  nothing in `core/` imports from `db/`, whose pool reads the settings and stops
  the process when one is missing, as under the unit tests.
- `backend/src/db/call-script.ts`: `readListCallTries(q)` and
  `DEFAULT_LIST_CALL_TRIES` - a whole number from 1 to 10, else 5
  (`readCallsPerPerson`'s pattern).
- `backend/src/db/list-dial.ts` (new):
  - `listCustomersToCall(limit, only)` - customers of lists `calling`, not set
    aside, with no result, fewer tries than the setting, `next_try_at` empty or
    past, no call under way to the customer **or to the phone**, the phone on no
    live `dnc_list` row and no lead's, and when `only` is given a phone in it - the
    test numbers outside production, as `leadsToCall` takes them
    (`backend/src/db/auto-dial.ts`); ordered by the list's `started_at`, the list,
    `not_placed`, `tries`, `row_number`; on `list_customers_due_idx`.
  - `stillDueListCustomer(id)` - the same for one.
  - `stopUnreachableListCustomers(client)` - every waiting customer of a list
    `calling` or `paused` whose phone is now on a live `dnc_list` row
    (`stopped_dnc`) or a lead's (`stopped_lead`), or who has used up the tries
    setting (`not_reached`) - each with `list_customer.stopped` and `why`; a customer
    with a call under way is left to that call's settling; returns the counts.
  - `settleListTry(client, callId)` - in the caller's transaction, the call and the
    customer's row locked; only while the call has an outcome and
    `try_settled_at` is empty: `afterTry` written - never over `form_filled` or a
    `stopped_*` result written while the call was open - `try_settled_at` set,
    `list_customer.settled` with `callId`, `tries`, `notPlaced`, `result` and
    `nextTryAt`. A second call to it does nothing.
  - `stopListCustomer(client, id, why)` - `stopped_dnc` or `stopped_lead`;
    `list_customer.stopped` with `why`.
  - A list call under way longer than `LEFT_OPEN_MINUTES`
    (`backend/src/api/left-open.ts`) blocks its customer's next call
    (`calls_one_list_call_under_way`, C02): `listCustomersToCall` counts them, and
    the worker logs `list_call.stuck` with the count (C11).
- `backend/src/core/activity.ts`: `list_customer.settled`, `list_customer.stopped`.

## Done when

- [x] `backend/src/core/list-tries.test.ts` (new): `nextTryAt` from a Monday, a
      Friday (to Monday), after the hours, in America/Phoenix and in a zone with
      daylight saving; `afterTry` for every `script_result`, key 2, the last try,
      one, two and three `not_placed` in a row, the setting at 3, an empty
      `script_result`, a result already `form_filled` or `stopped_dnc`.
- [x] `backend/scripts/list-dial-live-check.ts` (new): each reason a customer is not
      due, one at a time - a call under way to the same phone from another list
      included; the order across two lists and by `not_placed`;
      `stopUnreachableListCustomers` stops a DNC number, a new lead and a customer
      over a lowered setting, and leaves a due one and one with a call under way;
      `settleListTry` run twice on one call settles once; a form filled, then the
      try settled late, stays `form_filled`; `settleListTry` and `stopListCustomer`
      write and record in one transaction; the pick reads `list_customers_due_idx`
      (`EXPLAIN`).

## Tests

Unit tests for the rules, the live check for the SQL.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("Tries", "Set aside"), `docs/AUDIT.md` (the two actions),
`docs/SCHEMA.md` (`list_call_tries`: what reads it; `calls.try_settled_at`: who
writes it), `docs/LOGGING.md` (`list_call.stuck`).

## Not in this ticket

Calling these each look (C11); placing the call (C12); when a call settles (C16).

## As built

2026-12-15. As the ticket, and:

- **`afterTry` takes the customer's result now**, to keep a final one; a call never
  placed on a customer whose result is already final is no try.
- **The wall clock moved to `core/wall-clock.ts`** from `ai/callback-time.ts` -
  `localTime`, `instantAt`, `addDays`, `weekday` - so `nextTryAt` reads a zone's
  calendar as Seri's call-back times do, with no copy; Seri's 868 tests pass on it.
- **`LEFT_OPEN_MINUTES` moved to `core/calls.ts`**, as `NOT_PLACED_LIMIT` to
  `core/auto-dial.ts`: `db/` never imports `api/`. `api/left-open.ts` re-exports it.
- **`listCustomersToCall` returns `{ due, stuck }`**; its SQL is `LIST_PICK_SQL`,
  exported for the live check's `EXPLAIN`. `stillDueListCustomer(client, id, only)`
  reads the same rules under the caller's lock.
- **The stops are joins**, as C07's checks are - by the DNC list's and the leads'
  phones, each with its record in the statement.
- **The pick's plan:** with half the table waiting, Postgres reads it all and keeps
  the first few - 42 ms for 100,000 waiting of 200,000 - and reads
  `list_customers_due_idx` once most rows are finished, as on a database with a
  past; the live check proves the second. C26 measures it at size.
- **`list_call.stuck`** is logged by the worker, so `LOGGING.md` gets it with C11.
- **Proved:** 31 unit tests (`core/list-tries.test.ts`), `list-dial-live-check` 38.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
