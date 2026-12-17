# C12 · Starting and placing a list call

**Goal:** a list customer the dialler picked is started under their lock - the DNC
list and the leads checked again - and placed with Twilio as a robot call, its
webhooks pointing at the list's routes.

**Why:** `CALL-LISTS.md`, rule 3: the DNC list and the leads checked under the
customer's lock right before every call; rule 4: one call under way per customer.
The review of 2026-12-14 found a list paused between the pick and the start could
still ring, unless the start holds the list's row.

**Depends on:** C04, C10, C11 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:**
none - `call_lists_on` is off until C29, so nothing is placed on production.

## Build

- `backend/src/db/list-calls.ts` (new): `startListCall(customerId)` - one
  transaction, the customer's row locked and its list's row read
  `FOR SHARE OF call_lists`, so a pause waits for the start or the start sees the
  pause; refusals in order `not_found`, `list_not_calling`, `blocked` (the customer
  stopped `stopped_dnc`), `lead` (`stopped_lead`), `not_due`, `under_way`,
  `not_test_number`, each a `call.refused` with `reason`, `direction: 'automated'`
  and the list customer; otherwise the `calls` row with `list_customer_id` and
  `call.started`, each through `activityInsertWithCustomerSql` (C04).
- `backend/src/worker/place-auto-call.ts`: `placeListCall` - `placeAutomatedCall`
  with `automatedCallRequest` (`backend/src/integrations/twilio-calls.ts`) answering
  at `/auto/list-answer`; `linkAutomatedCall` and `failAutomatedCall` as for a
  lead's; filled into `DialDeps.placeList` (C11).
- `backend/src/integrations/twilio-calls.ts`: `automatedCallRequest` takes the
  answer path, `/auto/answer` by default.
- Log `auto_call.placed` and the stops with `listCustomerId` where it is a list call.

## Done when

- [x] `backend/scripts/list-calls-live-check.ts` (new): each refusal of
      `startListCall` recorded, the stops written; the call row and `call.started`
      in one transaction, naming the list customer; two starts at once - one call; a
      pause committed during a start - the start refused `list_not_calling` or the
      pause waits for it, never a call after the pause.
- [x] `backend/src/worker/auto-calls.test.ts`: a list customer placed through
      `placeList`; one never placed is closed `not_placed` and settles (C10).
- [x] `backend/src/integrations/twilio-calls.test.ts`: the request with the list's
      answer path, voicemail detection as for a lead's.

## Tests

Live, worker and unit tests.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("How a call is placed": a list call), `docs/LOGGING.md`,
`docs/AUDIT.md` (`call.started` and `call.refused` for a list customer),
`docs/CALL-LISTS.md`.

## Not in this ticket

What the call says (C15); the transfer (C13, C14).

## As built

2026-12-15. As the ticket, and:

- **The locks, then the checks**, in two statements: a statement that waits for a
  lock still reads the rest from its first snapshot, so the live check's two starts
  at once saw the second miss the first's call and hit
  `calls_one_list_call_under_way` - no second call, but an error, not a refusal.
  Read after the lock, the second is `under_way`.
- **The checks are `LIST_DUE_PARTS`** (`db/list-dial.ts`) - the pick's own, split
  into named parts both read - so neither copies the other; `stillDueListCustomer`
  (C10, C11) is gone, `startListCall` asking the same under the lock with each
  reason. A customer with no phone is `not_due`.
- **Records** go through `recordActivity`, which writes `list_customer_id` since C04.
- **`ListPlaceResult`** lives beside `PlaceAutoCallResult` in
  `worker/place-auto-call.ts`; a refusal is `skipped`, logged `auto_call.refused`
  with the reason.
- **`/auto/list-answer` has no route until C15**: a list call placed before then
  would reach Twilio's error. None can be - list calls are off everywhere until C29
  (`call_lists_on`) - and the e2e and live checks place none.
- **The worker test** of a list customer through `placeList` is C11's; a call never
  placed, closed `not_placed` and its try settled, is proved in the live check,
  where the database is.
- **Proved:** `list-calls-live-check` 25 (each refusal and its stop, the row and its
  record, two starts at once, a pause and a start at once both ways, the
  unconfirmed call settled); 2 request tests (`twilio-calls.test.ts`); 5 unit tests of
  `placeListCall` (`worker/place-auto-call.test.ts`, which now mocks `db/list-calls`).

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
