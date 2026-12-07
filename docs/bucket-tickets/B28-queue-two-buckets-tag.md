# B28 · Queue: Needs review · 2 buckets

**Goal:** a person who arrived in a new bucket while active in another appears in the
queue tagged **Needs review · 2 buckets**, until an agent picks them up.

**Why:** `BUCKETS.md`, "Active in one bucket at a time", and decision 1 (Jeel,
2026-11-27): the tag clears when an agent picks the person up, as Inbound reply does.
A person partway through their questions is not in the queue at all today
(`INCLUDED`, `backend/src/db/queue.ts`), so the tag alone is not enough - they must be
let in.

**Depends on:** B09, B23 · **Size:** S · **Status:** Done 2026-12-01 - held people in
the queue, tagged until picked up · **Deploy note:** migration 038, two indexes - safe
with the old code; with one bucket nobody is held, so nothing changes for anyone.

## Build

- `backend/src/db/lead-state.ts`: `HELD_SQL` - the lead has an arrival with result
  `held` that no pick-up has followed - no `lead.picked_up` record in `activity_log`
  (written by `db/claims.ts`) after the arrival's `arrived_at`.
- `db/queue.ts`: `INCLUDED` lets a held person in (never one on the DNC list); the fact
  `held` with the held bucket's name.
- `backend/src/core/queue-tags.ts`: a kind `two_buckets`, placed directly above
  `needs_review` in the order; once an agent holds the person, `working` wins as it
  does for every tag.
- `frontend/src/components/QueueStatus.tsx`: "Needs review · 2 buckets", in the same
  style as the other tags - short, no sentence - with its icon from `StatusIcon`.
- The frontend `QueueTag` type.

## Done when

- [x] `src/core/queue-tags.test.ts`: the new kind and its place in the order.
- [x] `scripts/queue-live-check.ts`: a held person in the queue with the tag; after a
      pick-up, "Working - name"; after a release with nothing done, not tagged again
      (the held arrival has been picked up); on the DNC list, not in.
- [x] `frontend/src/components/QueueStatus.test.tsx` (or the existing tag tests): the
      words and icon.

## Tests

The unit tests, the live check, the frontend test.

## Docs to update in the same commit

`docs/QUEUE.md` (who is in, the tag table, its rank), `docs/LEAD-FLOW.md`,
`docs/FRONTEND.md`, `docs/BUCKETS.md` (decision 1: built).

## Not in this ticket

Admin > Leads' status for held people (B29).

## As built

- **`TWO_BUCKETS_SQL`** (`backend/src/db/lead-state.ts`): the lead has an arrival with
  result `held` and no `lead.picked_up` in the activity log after its `arrived_at`
  (the log's `at`). Any held arrival not picked up since, not only the newest - a
  later re-delivery to the first bucket does not answer for it. Written against the
  arrival's lead, so Postgres works the set out once per statement, as
  `nobodyGotBackSince`.
- **`INCLUDED`** (`db/queue.ts`): one more reason that stands on its own - no score,
  and a closed lead too, the arrival having come after - inside the DNC bar, so a
  number on the list stays out. The page reads `two_buckets` for its rows and hands
  it to `queueTag` as `twoBuckets`.
- **The tag** (`core/queue-tags.ts`): `two_buckets`, eighth, directly above
  `needs_review`; `working` and everything else above it win. The screen
  (`QueueStatus.tsx`): "Needs review · 2 buckets", not bold, with Needs review's
  triangle - a review too, one picture for one state (`StatusIcon.tsx`).
- **Built differently - the name:** `TWO_BUCKETS_SQL`, not `HELD_SQL`, which
  `lead-state.ts` already has: an agent holding the lead (`workedSinceSql`).
- **Built differently - no bucket's name on the fact:** the ticket had the held
  bucket's name beside `held`. The words name no bucket, so nothing would read it;
  the lead page shows the person's buckets, the held one marked (B30).
- **Built differently - a pick-up before the arrival does not clear it:** a person
  held because an agent held them (`decideArrival`, decision 2) reads Working, and
  once let go is tagged until someone picks them up again - that agent was working
  the first bucket. Someone else's pick-up never clears it.
- **Built beyond the ticket - migration 038, two partial indexes:**
  `bucket_arrivals_held_idx` and `activity_log_picked_up_idx`. Timed at 50,000 leads,
  dev and the branch run in turn on one database: the queue as it opens 87.4 and 87.2
  ms before, 89.6 and 89.3 after; without the indexes 93.8 and 93.6 - Postgres read
  every arrival to find the held ones and split the log's look-ups over parallel
  workers that took longer to start than the work.
- **Built beyond the ticket - the speed check:** a second bucket with one person in
  a hundred held, every pick-up and a dozen log records a lead in the activity log -
  with pick-ups only, Postgres read the whole log, which production's size would
  have made slow - and the database vacuumed once loaded, as autovacuum keeps a live
  one. Admin > Configuration, which reads one bucket until B31, is timed before the
  second bucket is added.
- **With one bucket, nothing changes for anyone:** nothing writes a held arrival
  until a second bucket takes people in (B23 skips every phone we hold).
- **Tests:** `queue-tags.test.ts` 20 to 24 - the kind, above a review, below every
  other tag, nothing when not held. `queue-live-check` 132 to 146, each person taken
  in by the real `takeIn`: a partway person held - in, tagged, under their current
  bucket, received now, the one row so tagged; picked up, Working; let go, out; held
  while an agent held them - Working, tagged once let go, cleared by the next
  pick-up; someone else's pick-up leaves the tag; on the DNC list, out. Frontend: the
  words and icon, and a tagged row open to anyone (`lock.test.ts`). jest 2175 to
  2179; every live and upgrade check, 35, passes.
- **Seen failing first:** fifteen breaks, each failing a check - held people not let
  in; any arrival counted as held; a pick-up before the arrival clearing it, not one
  after; a pick-up never clearing it; a release taken for a pick-up; anyone's pick-up
  clearing it; anyone's held arrival counting; held people let past the DNC bar; the
  row's fact not handed to the tag; the tag below Needs review, or above a request for
  a rep, or worded as a plain review; on the screen other words, another icon, or
  bold.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
