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

**Depends on:** F21 · **Size:** M · **Status:** Done 2026-12-27 · **Deploy note:** list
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

- [x] `api/__tests__/auto-call-webhooks.test.ts`: a 1 with nobody free, a ring run
      out, a hold over - Seri's TwiML; Seri unable - the busy line.
- [x] `api/hold-watch.test.ts`: a call taken by Seri is not offered or rechecked.
- [x] `core/list-tries.test.ts`: `callback_booked` final; a hang-up on Seri a try.
- [x] `backend/scripts/list-calls-live-check.ts`: her result and the try; her
      callback on the card; Seri unable - on the card with no callback; got back to -
      off it.
- [x] `npm run speed`: the card at its time in `QUEUE.md`.
- [x] `npm run e2e`: a list customer presses 1, nobody free, Seri books a time, the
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

- **`handListCallToSeri`** (`db/auto-calls.ts`, new): the robot's list call locked -
  no result, not over, not hers - `seriCanTake` for `callBucketIdSql` (the list's
  bucket); yes - `seri_ready_at` set and `call.to_seri` with `via`. **"The hold ended
  on the call" is `seri_ready_at` itself**: `onHoldSql` leaves out a call she has, so
  `ON_HOLD_SQL`, `callsOnHold`, the hold offers and the dial room's hold all drop it
  - no new column, `held_at` kept as the record. **The watcher's unit test cannot
  see an SQL rule**, so "never offered or rechecked" is proved in
  `list-calls-live-check` (`callsOnHold`), not `hold-watch.test.ts`.
- **The three places** (`listToSeriTwiml`, `api/twilio-webhooks.ts`): `planListYes`'s
  `end`, `/auto/after`'s `end` plan, `/auto/hold`'s busy line while on hold. Each
  falls back to today's busy line and `transfer_missed` when she cannot - or for a
  lead's call, which the lock refuses (her own call's transfer nobody took is F23's).
- **`keepCallResult`** keeps her result on the robot's list call once it is hers
  (`LockedCall.seri`); her callback is the customer's.
- **`afterTry`**: `callback_booked` - `reached`, no retry.
- **The card** reads two parts by `UNION ALL`, each on its own partial index - 055's
  call backs and **063**'s 1s (`calls_list_ones_missed`), proved used by
  `missed-ones-upgrade-check`. A 1 nobody took before 063's deploy is on the card
  too (`DEPLOY.md`'s note). The card at 50,000 leads: 1.0 ms, as dev.
- **The end-to-end script** (29e): Zed presses 1 with nobody free and nobody just
  off a call; Seri, by the file's name, books his time; on the card with it;
  `reached`.
- Log events `auto_call.list_to_seri`, `auto_call.list_to_seri_failed`.
- Checks: `list-calls-live-check` 94, `missed-ones-upgrade-check` 7, webhook tests
  237 with the tries', e2e 290.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
