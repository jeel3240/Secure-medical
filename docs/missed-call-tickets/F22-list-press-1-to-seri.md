# F22 · A list customer's 1 nobody took goes to Seri

**Goal:** A list customer who presses 1 on the robot's call and whom nobody takes -
nobody free at the 1, the ring run out, or the hold over with nobody - is answered by
Seri in `intake` mode; when she cannot take it, they hear today's busy line and show
on the Missed calls card. A time booked ends the robot's tries; the hold never pulls
a call back from her.

**Why:** Found in the survey and decided with Jeel, 2026-12-26: today they hear
"Connecting you now" then "An agent will call you back shortly", and show nowhere -
no callback, not on the card (`missed-list-calls.ts` reads calls to us only); a 1
nobody took counts as a try and the robot calls again (`afterTry`,
`backend/src/core/list-tries.ts`, has no case for it).

**Depends on:** F21 · **Size:** M · **Status:** To do · **Deploy note:** list
customers who press 1 with nobody free talk to Seri; those she cannot take appear on
the card.

## Build

- `backend/src/api/twilio-webhooks.ts`: `planListYes`'s `end` branch, `/auto/after`
  for a list call (`planNobodyTook` ending in the busy line) and `/auto/hold` with
  the hold over (`backend/src/api/hold-watch.ts`, the watcher) - `seriTwiml` in
  `intake` for the list customer when `seriCanTake` for the list's bucket;
  `seri_ready_at` set; her action `/auto/ai-after`.
- `backend/src/db/auto-calls.ts`: the hold ended on the call when Seri takes it, so
  `ON_HOLD_SQL`, `callsOnHold` and the dial room's hold no longer see it.
- `backend/src/core/list-tries.ts` `afterTry` and `backend/src/db/list-tries.ts`
  `settleListTry`: Seri's `callback_booked` - final (`reached`), no robot retry;
  her other results - a try, as today.
- Her callback is the list customer's (F08, F15), on the card (F16).
- `backend/src/db/missed-list-calls.ts` `MISSED_LIST_CALLS_SQL`: a 1 nobody took that
  Seri could not take is on the card - read by an index, as 055's.

## Done when

- [ ] `api/__tests__/auto-call-webhooks.test.ts`: a 1 with nobody free, a ring run
      out, a hold over - Seri's TwiML; Seri unable - the busy line.
- [ ] `api/hold-watch.test.ts`: a call taken by Seri is not offered or rechecked.
- [ ] `core/list-tries.test.ts`: `callback_booked` final; a hang-up on Seri a try.
- [ ] `backend/scripts/list-calls-live-check.ts`: her result and the try; her
      callback on the card; Seri unable - on the card with no callback; got back to -
      off it.
- [ ] `npm run speed`: the card at its time in `QUEUE.md`.
- [ ] `npm run e2e`: a list customer presses 1, nobody free, Seri books a time, the
      card shows it.

## Tests

Route and watcher tests; the tries' unit tests; the live check for the result, the
try and the card; the speed check; the e2e.

## Docs to update in the same commit

- `docs/CALL-LISTS.md` (press 1, the tries), `docs/AUTO-CALL-TRANSFER.md` ("The hold
  line"), `docs/QUEUE.md` ("Missed calls"), `docs/AI-AGENT.md`, `docs/SCHEMA.md` (the
  index), `docs/AUDIT.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

The next-day call to a list customer who hung up on Seri (F25-F28).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
