# F16 · The queue and the card show Seri's callback

**Goal:** A person with Seri's callback from a call shows "Wants a call · Tue 10 AM"
from the booking - a lead in the queue, a list customer on the Missed calls card -
and is first at that time; a lead whose call nobody took and whom Seri could not
answer is first with "Missed call", every lead, not only new callers.

**Why:** Jeel, 2026-12-26: "write clear tag they want call", first at their time
(`MISSED-CALLS.md`, Decisions). Today a missed SMS lead sorts by its tier
(`MISSED_CALLED_IN_AT_SQL` in `backend/src/db/lead-state.ts` puts only a new caller
first), and the card knows no callback.

**Depends on:** F08, F15 · **Size:** M · **Status:** Done 2026-12-26 · **Deploy note:** every
missed SMS lead nobody got back to moves to the top of the queue.

## Build

- `backend/src/core/queue-tags.ts` `queueTag`: a missed call with Seri's open
  callback from it - `wants_call` with its time; the order of urgency kept
  otherwise.
- `backend/src/db/queue.ts` `INCLUDED`: a lead with Seri's open callback from a call
  to us is in, whatever its score.
- `backend/src/db/lead-state.ts`: the first-in-queue time of a missed call for any
  lead nobody got back to (from `MISSED_CALLED_IN_AT_SQL`, renamed for what it is),
  none while Seri's callback for it waits for its time; at its time
  `PROMISED_CALLBACK_DUE_AT_SQL` puts it first, as today.
- `backend/src/db/missed-list-calls.ts` `missedListCalls`: the open callback's time;
  a due one first.
- `frontend/src/components/QueueStatus.tsx`: "Wants a call · Tue 10 AM";
  `frontend/src/pages/QueuePage.tsx` `MissedCalls`: the same words on the card.

## Done when

- [x] `core/queue-tags.test.ts`: the tag with its time; the others unchanged.
- [x] `backend/scripts/queue-live-check.ts`: an SMS lead missed, Seri unable - first;
      Seri's callback - in, tagged, not first until its time, first at it; got back
      to - neither.
- [x] `backend/scripts/calls-live-check.ts` (the card): a list customer's callback on
      the card with its time, due first.
- [x] `npm run speed`: the queue and the card at their times in `QUEUE.md`.
- [x] `QueueStatus.test.tsx`, `QueuePage.test.tsx`: the words.

## Tests

The tag's unit tests; live checks for who is in and the order; the speed check; the
screen's tests.

## Docs to update in the same commit

- `docs/QUEUE.md` ("The order", "The tag", "Missed calls"), `docs/PAY-PER-CALL.md`
  (rule 5: every missed lead first), `docs/INCOMING-CALLS.md` ("A missed call"),
  `docs/FRONTEND.md`, `docs/TESTING.md`.

## Not in this ticket

What she heard on the pages (F17).

## As built

- **The tag:** `queueTag` takes `wantsCall` - Seri's open call back from a call to
  us, the earliest (`calledUsCallback`, `backend/src/db/lead-state.ts`: `ai_booked`,
  booked on an inbound call) - and with a missed call reads `wants_call` with `at`,
  `due` once its time has come, in place of `missed_call` and above every tag but
  Working. Once someone gets back to them there is no missed call, and her call back
  reads as any: "Callback · 10:00 AM".
- **Who is in:** `CALLED_US_CALLBACK_SQL` in `INCLUDED` - open, so none after an
  outcome.
- **The order:** `MISSED_CALLED_IN_AT_SQL` became `MISSED_CALL_AT_SQL`: the first
  missed call nobody got back to, every lead's, skipping one with Seri's call back
  open booked on it or a later call to us (`booked_by_call_id >= mc.id`). "While it
  waits for its time" became "while it is open": at its time
  `PROMISED_CALLBACK_DUE_AT_SQL` ranks it by the time they gave, not by the call - a
  later missed call she did not answer puts them first again.
- **The card:** `MISSED_LIST_CALLS_SQL` is the missed call backs (as before, on 055)
  full-joined with each list customer's open call back (on 060's
  `callbacks_one_open_per_list_customer`); a row carries `callbackAt` and `due`, a
  due one first. A customer with only a call back - F22's 1 - is on the card too,
  `calls` 0, Called the call it was booked on. Its Status column reads "Wants a call
  · Tue 10 AM", or "Missed call".
- **The words:** `formatDayAndHour` (`frontend/src/lib/format.ts`) - "Tue 10 AM",
  "Tue 10:30 AM", a date beyond the week either side. The order line now says
  "Missed calls ... first" (`orderText`), every lead's.
- **Found on the way:** F15's `details-heard-live-check` passed `firstName: null` to
  `seedListCustomer`, which takes a string or nothing - the scripts typecheck caught
  it here; fixed (the check runs transpile-only, so it had passed).
- **Speed** at 50,000 leads, dev then this, each on its own database: the queue as
  it opens 91 ms and 95, one tier 90 and 95, the last 7 days 9 and 9, the card 0.9
  and 1.0.
- **Checks that read the old order:** `calls-live-check`'s new caller "first in the
  queue" and four of the end-to-end script's now allow every promised call ahead -
  missed calls among them, some read Working (`promisedCall` in `end-to-end.ts`).
- **Checks:** `queue-live-check` (163), `calls-live-check` (264),
  `queue-tags.test.ts` (30), `QueueStatus.test.tsx`, `QueuePage.test.tsx`.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
