# B23 · Taking a person in

**Goal:** one transaction takes a contact into a bucket: it gathers the facts, asks
`decideArrival`, and writes the lead, the conversation, the arrival and any block -
and today's poller uses it, so it runs on production before anything else changes.

**Why:** the rules (B22) need one place that acts on them atomically. Replacing
`insertLead` (`backend/src/worker/poller.ts`) now proves it on real traffic with one
bucket.

**Depends on:** B08, B09, B22 · **Size:** M · **Status:** Done 2026-12-01 - `takeIn`,
one transaction, the poller's insert replaced · **Deploy note:** none - with one
bucket nothing changes for anyone.

## Build

`backend/src/db/arrivals.ts`:

- `arrivalFacts(client, leadId, bucketId)` - one query for everything B22 needs.
- `takeIn(contact, bucketId)`, one transaction:
  1. find the lead by phone and lock it (`FOR UPDATE`), or insert it
     (`ON CONFLICT (phone)`), so two takes for one phone cannot both start a
     conversation;
  2. **skip** if this person already has an unmoved arrival in this bucket - today's
     poller re-reads contacts inside its 5-minute overlap, and until B24 moves people
     nothing is ever moved, so this keeps one arrival per person per bucket, as
     "known phone skipped" does today;
  3. expire an open conversation already past its expiry - the poll runs before the
     expiry sweep (`worker/index.ts`), and `one_open_conversation_per_lead` would
     refuse the new one;
  4. `decideArrival(arrivalFacts(...))`;
  5. act: the conversation (`startConversation` with the bucket), the arrival
     (`recordArrival`), the block (`blockNumber`);
  6. return whether a first question is owed - sent by the caller after the commit,
     as today.
- `worker/poller.ts`: `insertLead` replaced by `takeIn(contact, onlyBucket)`.

## Done when

- [x] `scripts/arrivals-live-check.ts`, against a real database: every decision row
      of B22, end to end - the rows written, nothing else; a stale open conversation
      expired, then started; the skip; two `takeIn`s racing for one phone - one lead,
      one conversation.
- [x] `src/worker/poller.test.ts` updated: the poller calls `takeIn`, then the opener
      when one is owed.
- [x] `scripts/activity-live-check.ts`'s real `pollOnce` run passes - opted out,
      blocked, the block kept.
- [x] `npm run e2e` passes.

## Tests

The live checks; the poller unit test; the e2e.

## Docs to update in the same commit

`docs/POLLER.md` (a cycle: `takeIn`), `docs/STATE-MACHINE.md` ("A number that comes
back": built, for one bucket), `docs/BUCKETS.md`.

## Not in this ticket

Reading groups by membership and moving people (B24).

## As built

- **`takeIn(contact, bucketId)`** (`backend/src/db/take-in.ts`), one transaction:
  the lead found by phone and locked (`FOR UPDATE`), or saved (`ON CONFLICT (phone)
  DO NOTHING`, then found and locked - the insert waits for a take of the same phone
  to commit); skipped when the person has an arrival in this bucket not yet moved;
  `arrivalFacts` - one query for every fact B22 needs; `decideArrival`; then what it
  says: their open conversation expired, the conversation started
  (`startConversation`), the arrival (`recordArrival`), the block (`blockNumber`).
  It returns whether the person was taken in, whether they were new, the result,
  and whether a first question is owed - sent by the poller once committed
  (`openLead`), as before.
- **The poller** (`worker/poller.ts`): `insertLead` and its do-not-call check gone;
  each contact in the group is handed to `takeIn` in the one bucket
  (`takeInContact`). `poll.tick` counts `returned` - someone we hold started again -
  and `noted` - held, a wrong number, mid-flow - beside `inserted`, `suppressed` and
  `skipped`.
- **Built differently - the module:** `db/take-in.ts`, not `db/arrivals.ts`:
  `db/lead-state.ts` imports `db/arrivals.ts` (`MAKES_NEW`), and `takeIn` needs
  `lead-state.ts` (`newestConversation`) - the two would import each other.
- **Built differently - expiring:** the ticket expired an open conversation past
  its deadline before deciding. `takeIn` expires it when the decision says to
  (`expireOpen`): a person started. A held person's stale conversation is left for
  the sweep, a minute later at most, rather than changed for an arrival that starts
  nothing. The deadline is the sweep's own rule, now one copy for both
  (`pastExpirySql`, `db/sql.ts`); expiring is recorded as the sweep's is, by the
  conversation row (`AUDIT.md`).
- **Built differently - the review that holds** is the person's newest
  conversation's: an old review followed by other conversations is history, as the
  card and the queue read the newest - otherwise one review would hold a person out
  of every bucket for good. A wrong number is in force by `CLOSED_SQL`'s rule (B19).
- **With one bucket, nothing changes for anyone.** Every lead holds an arrival in
  antibiotics not yet moved (B09's backfill, and the poller since), and nothing moves
  them until B24 - so every phone we hold is skipped, as before; a new contact is
  taken in as before - the same lead, conversation, arrival and block, now through
  `decideArrival`.
- **The lock matters:** without `FOR UPDATE`, two takes of someone we hold raced into
  `bucket_arrivals_one_unmoved` and one failed - seen in the live check with the lock
  taken out.
- **Tests:** `arrivals-live-check` 37 to 70 - every decision of B22's on a real
  database, the rows written and nothing else (in `POLLER.md`, "Tests"), a stale
  conversation expired then started - or left when held - the skip, two buckets in
  one read, two takes racing for a new phone and for a known one. `poller.test.ts` 40
  to 36: `takeIn` faked - what the poller hands it, who it texts, what it counts;
  the SQL-detail cases it had moved to the live check. `activity-live-check`'s real
  poll - opted out, released, blocked, the block kept - passes as it was; every live
  and upgrade check, 35, passes; `npm run e2e`, 144. jest 2179 to 2175.
- **Seen failing first:** nineteen breaks, each failing a check - no skip; the lead
  not locked; a new person taken for a known one; a released block counted; every
  newest conversation here; an open one never past its deadline, or always here; a
  deactivated agent holding them; a done callback open; a review never read; a wrong
  number always in force; a stale conversation not expired; an opted-out number not
  blocked; the arrival without its conversation; the deadline a day late (the shared
  rule); and in the poller a first question to everyone taken, someone returning
  counted as new, noted counted as suppressed, the group not handed on.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
