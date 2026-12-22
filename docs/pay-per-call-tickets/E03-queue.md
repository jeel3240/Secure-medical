# E03 · Called-in leads in the queue

**Goal:** A lead whose newest conversation is `called_in` is in the queue until
closed, with no score; missed, it is first, as a promised call.

**Why:** Jeel, 2026-12-22: a missed pay-per-call caller waits first in the queue.
A missed call that rang everyone books nobody's callback, so today it would sort by
tier - and a caller has none, so it would sink after LOW (`QUEUE.md`, "The order").

**Depends on:** E02 · **Size:** S · **Status:** To do · **Deploy note:** none - no
such lead until E04.

## Build

- `backend/src/db/queue.ts` `INCLUDED`: newest conversation `called_in` and not
  closed (`CLOSED_SQL`) - no score needed.
- `backend/src/db/lead-state.ts`: the promised time (`promised_at`) takes a missed
  call's time when the newest conversation is `called_in` and the missed call is
  unreturned (`MISSED_CALL_SQL`'s "since" rule, `nobodyGotBackSince`, reused).
- The queue's tag stays Missed call.

## Done when

- [ ] `backend/scripts/calls-live-check.ts` (or the queue's live check): a
      `called_in` lead in with score 0; closed, out; a missed one above a HOT lead;
      called back, back to its place.
- [ ] `npm run speed`: the queue's timings within the last run's.

## Tests

Live checks - the rule is SQL in the queue; the speed check because the queue's
read changes.

## Docs to update in the same commit

`docs/QUEUE.md` ("Who is in it", "The order"), `docs/PAY-PER-CALL.md`, this ticket
and the tracker's row.

## Not in this ticket

Admin > Leads (E02); making the lead (E04).

## As built

*Empty until the ticket is done.*

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
