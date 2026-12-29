# F26 · The dialler places it

**Goal:** The dialler places each due next-day call, before new leads' first calls,
only inside calling hours and only while an agent has Taking calls on - a day with
nobody leaves it due for the next calling day - to a lead or a list customer, with
voicemail detection as on Seri's calls; it is never counted as a list customer's
robot try.

**Why:** Jeel, 2026-12-26: "A is proper wait" - the call waits until someone can
take its transfer; calling anyway "create bad impression". The dialler already
places nothing with nobody free (`callsToPlace`, `backend/src/core/auto-dial.ts`).
A list customer's call is settled as a try (`settleListTry`,
`backend/src/db/list-tries.ts`; `failAutomatedCall`, `backend/src/db/auto-calls.ts`).

**Depends on:** F04, F25 · **Size:** M · **Status:** Done 2026-12-27 · **Deploy note:** from
this deploy next-day calls go out - watch the first ones.

## Build

- `backend/src/worker/auto-calls.ts`, each look: next-day calls first
  (`callBacksDue`, F25) within the room (`dialRoom`, `callsToPlace`); then leads and
  lists as today, in what is left.
- `backend/src/db/auto-calls.ts` `startCallBack` (new), the lock - refusals
  `not_found`, `blocked`, `no_permission` (F04's check), `got_back`, `already`,
  `bucket_off` (Seri cannot take it for the bucket); the automated row naming the
  person and `call_back_of`; `call.started` and every refusal recorded.
- `backend/src/worker/place-auto-call.ts`: placed as Seri's calls are
  (`automatedCallRequest`, `backend/src/integrations/twilio-calls.ts`); `/auto/answer`
  gives Seri in `call_back` mode.
- `backend/src/db/list-tries.ts` `settleListTry` and `failAutomatedCall`: a call with
  `call_back_of` set is no try.
- One try: no answer, voicemail or a hang-up settles it (`settleAutomatedCall`); the
  person stays in the queue or on the card.

## Done when

- [x] `backend/scripts/auto-dial-live-check.ts`: a due next-day call placed before a
      new lead; nobody free - nothing placed, still due; outside hours - nothing.
- [x] `backend/scripts/auto-calls-live-check.ts`: `startCallBack` placed; each
      refusal recorded; a second one for the same missed call refused.
- [x] `backend/scripts/list-calls-live-check.ts`: a list customer's next-day call
      counts no try.
- [x] `npm run e2e`: a caller hangs up on Seri; the next calling day (the clock stood
      in) her call is placed to them.

## Tests

Live checks for the order, the lock and the tries; the e2e from the hang-up to the
call.

## Docs to update in the same commit

- `docs/AUTO-CALLS.md` ("Traffic", "How a call is placed"), `docs/CALL-LISTS.md`
  (the tries), `docs/ADMIN-LEADS.md` (the Call column), `docs/DASHBOARD.md` (Seri's
  results), `docs/AUDIT.md`, `docs/LOGGING.md`, `docs/TESTING.md`.

## Not in this ticket

What she says (F27); the voicemail's words (F28).

## As built

- **The look** (`dialDueLeads`): `callBacksDue` then `placeCallBack`, first, with
  the look's room and the buckets held back; the leads get the room left, the
  lists what the leads leave; a call Twilio would not place for our reasons ends
  the look as for a lead's. `DialLook` gains `callBacksDue` and `callBacksPlaced`
  (logged with the look).
- **The due read is narrowed beyond F25** - the bucket's calls on with a pack, not
  held back, and the test numbers outside production - so a look never refuses
  and records the same next-day call every half minute.
- **`startCallBack`** (`db/auto-calls.ts`, new) as the ticket says, plus
  `not_test_number`; a lead's next-day call names their newest conversation, as
  every automated call of a lead's must (`calls_automated_has_source`), left out of
  the one-per-conversation index by 065.
- **`placeCallBack`** (`worker/place-auto-call.ts`, new) - Twilio as for her calls;
  **`/auto/answer`** takes a call with `call_back_of` in `call_back`
  (`isCallBack`). Her words for it are F27's - until then her own call's greeting.
- **Never a try**: `settleListTry`, `settleOpenListTries`, the stuck-list count and
  the results file's Last call leave out `call_back_of`.
- **Admin > Leads' Call column and the dashboard** count it as her call - its
  conversation is the lead's newest.
- **The end-to-end script** (29f): Uma hangs up on Seri; not due today; a look at
  the next calling day (`nextDayCallFrom`, the clock stood in) places it, at
  `/auto/answer` in `call_back`; one try, never due again.
- Checks: `auto-dial-live-check` 138, `auto-calls-live-check` 213,
  `list-calls-live-check` 96, `call-backs-due-live-check` 19 (the narrowed read),
  the worker's tests 44, e2e 297.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
