# E03 · Called-in leads in the queue

**Goal:** A lead whose newest conversation is `called_in` is in the queue until
closed, with no score; missed, it is first, as a promised call.

**Why:** Jeel, 2026-12-22: a missed pay-per-call caller waits first in the queue.
A missed call that rang everyone books nobody's callback, so today it would sort by
tier - and a caller has none, so it would sink after LOW (`QUEUE.md`, "The order").

**Depends on:** E02 · **Size:** S · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** none - no such lead until E04.

## Build

- `backend/src/db/queue.ts` `INCLUDED`: newest conversation `called_in` and not
  closed (`CLOSED_SQL`) - no score needed.
- `backend/src/db/lead-state.ts`: the promised time (`promised_at`) takes a missed
  call's time when the newest conversation is `called_in` and the missed call is
  unreturned (`MISSED_CALL_SQL`'s "since" rule, `nobodyGotBackSince`, reused).
- The queue's tag stays Missed call.

## Done when

- [x] `backend/scripts/queue-live-check.ts`: a
      `called_in` lead in with score 0; closed, out; a missed one above a HOT lead;
      called back, back to its place.
- [x] `npm run speed`: the queue's timings within the last run's.

## Tests

Live checks - the rule is SQL in the queue; the speed check because the queue's
read changes.

## Docs to update in the same commit

`docs/QUEUE.md` ("Who is in it", "The order"), `docs/PAY-PER-CALL.md`, this ticket
and the tracker's row.

## Not in this ticket

Admin > Leads (E02); making the lead (E04).

## As built

2026-12-22. As the ticket, with these differences:

- **The rule is `MISSED_CALLED_IN_AT_SQL` (`backend/src/db/lead-state.ts`)**, a third
  term in the queue's `LEAST` for `promised_at`. It reads the missed call only when
  the newest conversation is `called_in`, so every other lead pays nothing for it.
- **The checks are in `queue-live-check`**, not `calls-live-check`. They cover:
  - a `called_in` lead in with score 0, after the tiered leads;
  - missed: above a HOT lead, tagged Missed call;
  - called back: back to its place, still in;
  - closed: out.
- **The speed check:** 50,000 leads, the baseline (`dev` before this ticket) and
  this ticket, each loaded fresh.
  - The queue as it opens: 97.3 and 98.7 ms. One tier: 97.0 and 98.4. The last
    7 days: 8.8 and 9.1. One bucket: 96.6 and 99.1.
  - Admin > Leads within a millisecond or two of the baseline.
  - The queue's name search read 10.5 ms, then 24.5. Both versions timed in turn
    on the one database: 24.4 and 24.4 ms, twice. The difference was the two
    loads' random data, not the change.

Proved by:
- `queue-live-check` at 153;
- the backend's tests, lint and both typechecks;
- every live check and `docker compose build api worker`, run before the merge.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
