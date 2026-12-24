# E10 · Missed calls on the queue

**Goal:** A list customer who rang us and whom nobody took shows on the Queue page,
in a Missed calls card above the leads, for everyone, until someone gets back to
them. Each row names them, their number, their list and when they called; opening
it opens their page, where Call is (E11).

**Why:** Jeel, 2026-12-24: "if no one pick it should show on queue so agent know he
missed call". A missed call back was only on the customer's own page - "Called us ·
nobody free" - with no callback, no text and no place in the queue, since the queue
holds leads and a list customer is never one (`CALL-LISTS.md`, rule 1).

**Depends on:** E09, E11 · **Size:** M · **Status:** Done 2026-12-24 - proved under As built · **Deploy note:**
migration 055, by the usual runbook.

## Build

- `backend/src/db/missed-list-calls.ts` (new): `missedListCalls()` - each list
  customer with a call back missed (`calls`: inbound, `outcome = 'missed'`) that
  nobody has got back to since: no later call of theirs that a rep placed, or that
  a rep took - a call back answered, or a 1 taken; their status not set since; their
  number not on the DNC list. One row per customer: the newest such call's time and
  how many, newest first, at most 50.
- Migration 055: an index on those calls alone - inbound, missed, a list
  customer's - so the queue's poll every five seconds never reads the robot's list
  calls.
- `backend/src/api/leads.ts` `GET /api/leads`: `missedListCalls` beside the leads,
  whatever the filters - the queue's filters are about leads.
- `frontend/src/api/leads.ts`: the type. `frontend/src/pages/QueuePage.tsx`: the
  card, above the leads, only when there is one: name - the number when there is
  none - and number, the list, how long ago (the time on hover), "2 calls" when
  more than one; a row opens their page.

## Done when

- [x] `backend/scripts/call-lists-live-check.ts` (or `calls-live-check.ts`): a call
      back missed is listed; cleared by a rep's call to them, by a later call back
      taken, by a 1 taken, by their status set, by the DNC list - and not by a call
      back missed again, which counts two; one row per customer, newest first.
- [x] The read uses migration 055's index (`EXPLAIN`); `npm run speed` with a
      100,000-customer list.
- [x] `api/__tests__/queue.test.ts`: `missedListCalls` in the response, whatever the
      filters.
- [x] The frontend's tests: the card with rows, hidden with none, a row opening the
      customer's page.
- [x] The e2e: Cal rings back, nobody free - on the card; Maya calls him from his
      page (E11) - off it.

## Tests

The live check for who is listed and what clears it; the speed check; route and
page tests; the e2e.

## Docs to update in the same commit

- `docs/QUEUE.md`: the card and `missedListCalls`.
- `docs/CALL-LISTS.md`: "A customer calling us back" - missed, on the queue.
- `docs/SCHEMA.md` (055), `docs/FRONTEND.md`, `docs/TESTING.md`.
- `docs/PAY-PER-CALL.md`, `docs/WORKFLOW.md` (055), `docs/DEPLOY.md` and this
  tracker.

## Not in this ticket

A missed list call back on the dashboard, or a count in the top menu. A missed call
back from before E09's deploy: until then a list customer calling back was an
unknown caller, with no call of theirs to list.

## As built

2026-12-24. As the ticket, with these differences:

- **The live check is in `calls-live-check.ts`**, after E11's, where the incoming
  call, the claim and the rep's call it clears with are already at hand.
- **`CALL-LISTS.md`'s rule 2 now names the card:** a list customer is never in the
  queue's leads; a call back of theirs nobody took is on the card above them.
- **A call back taken clears it at the claim**, while the call is on, not at its end -
  as a lead's missed call is cleared by a call under way.
- **The robot reaching them is not getting back to them:** only a rep taking their 1.
- **The card's words:** "Missed calls" and how many; the first name - the number when
  there is none - the list, how long ago (`formatAge`, the time on hover), "· 2
  calls", and Open.

Proved by:
- `calls-live-check` at 242: missed, listed with her number and list; again, two
  calls; Fay after, newest first; off at a rep's call - unanswered too - at a call
  back taken, at a 1 taken but not at the robot reaching him, at a status set, at the
  DNC list; missed again after a status, back on with one call; E09's Cleo on it; the
  limit; read on `calls_list_call_backs_missed`;
- `queue.test.ts` at 35: in the response, whatever the filters; not read signed out;
- the frontend at 735: no card with none; above the leads, by name or number, list,
  two calls; a row opening their page; shown with no lead in view;
- the speed check at 50,000 leads and a 100,000-customer list with 134,243 calls: the
  card 0.9 ms (slowest 1.9); the queue as it opens 93 ms, as `QUEUE.md` has it;
- the e2e at 269: Cal missed, on the card, Maya calls him, off it;
- lint, types and the builds.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
