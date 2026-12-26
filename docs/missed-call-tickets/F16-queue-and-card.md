# F16 · The queue and the card show Seri's callback

**Goal:** A person with Seri's callback from a call shows "Wants a call · Tue 10 AM"
from the booking - a lead in the queue, a list customer on the Missed calls card -
and is first at that time; a lead whose call nobody took and whom Seri could not
answer is first with "Missed call", every lead, not only new callers.

**Why:** Jeel, 2026-12-26: "write clear tag they want call", first at their time
(`MISSED-CALLS.md`, Decisions). Today a missed SMS lead sorts by its tier
(`MISSED_CALLED_IN_AT_SQL` in `backend/src/db/lead-state.ts` puts only a new caller
first), and the card knows no callback.

**Depends on:** F08, F15 · **Size:** M · **Status:** To do · **Deploy note:** every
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

- [ ] `core/queue-tags.test.ts`: the tag with its time; the others unchanged.
- [ ] `backend/scripts/queue-live-check.ts`: an SMS lead missed, Seri unable - first;
      Seri's callback - in, tagged, not first until its time, first at it; got back
      to - neither.
- [ ] `backend/scripts/calls-live-check.ts` (the card): a list customer's callback on
      the card with its time, due first.
- [ ] `npm run speed`: the queue and the card at their times in `QUEUE.md`.
- [ ] `QueueStatus.test.tsx`, `QueuePage.test.tsx`: the words.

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

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
