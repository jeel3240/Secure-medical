# B09 · Migration: bucket arrivals

**Goal:** every time a person is taken into a bucket, one add-only row says so -
starting with today's poller and every lead already in the database.

**Why:** `BUCKETS.md`, "The database": `bucket_arrivals` is where "which buckets is
this person in, and since when" lives. Today a known phone is skipped and leaves no
trace.

**Depends on:** B07 · **Size:** M · **Status:** Done 2026-11-28 - migration 028; the arrivals live and upgrade checks, the poller's tests, every live check and the e2e · **Deploy note:** additive;
deploy outside the robot's hours until B02 is in.

## Build

- **Migration** (the next free number):
  - `bucket_arrivals`: `id BIGSERIAL`, `lead_id` and `bucket_id` (NOT NULL foreign
    keys), `arrived_at TIMESTAMPTZ NOT NULL DEFAULT now()` (when we took them in),
    `ezt_added_at` (the contact's `createdAt`), `source`, `result` (named check:
    `started`, `held`, `blocked`, `wrong_number`, `mid_flow`), `conversation_id`
    (foreign key, nullable), `moved_at TIMESTAMPTZ` (empty until B24 moves them);
  - checks: `started` has a conversation;
  - a unique index: one arrival with `moved_at IS NULL` per `(lead_id, bucket_id)`;
  - an index on `(lead_id, arrived_at DESC)` for "the newest arrival" (B11);
  - add-only: a trigger refuses `DELETE`, and any `UPDATE` except filling an empty
    `moved_at`, once (`refuse_change()` from 006 is the model);
  - **backfill**: one arrival per existing lead - the antibiotics bucket;
    `arrived_at = COALESCE(leads.ezt_added_at, leads.created_at)`, so every lead's
    "Received" stays exactly what it is today (B11); `ezt_added_at` and `source` from
    the lead; `result` `started` with its first conversation, or `blocked` when that
    conversation is `suppressed`. A lead with no conversation (scripts only) gets no
    arrival - B11 keeps the fallback to `leads.created_at`. A guard: the migration
    stops unless every lead with a conversation got exactly one arrival.
- `backend/src/db/arrivals.ts` (new): `recordArrival(client, entry)`.
- `worker/poller.ts`, `insertLead`: writes the new lead's arrival in its transaction -
  `started`, or `blocked` for a suppressed lead.

## Done when

- [x] `scripts/arrivals-live-check.ts`: the poller's new lead gets one arrival; the
      checks and the unique index refuse what they should (named); an update other
      than filling `moved_at` refused; a delete refused; `moved_at` filled once, not
      twice.
- [x] `scripts/arrivals-upgrade-check.ts` (B03): leads seeded in the old shape - with
      and without `ezt_added_at`, suppressed, a lead with two conversations (dev) -
      each gets the right arrival; `arrived_at` equals today's "Received".
- [x] `src/worker/poller.test.ts`: the arrival is written in the lead's transaction.

## Tests

The live check, the upgrade check, the poller unit test.

## Docs to update in the same commit

`docs/SCHEMA.md` (the table, its trigger and indexes), 
`docs/WORKFLOW.md`, `docs/AUDIT.md` (arrivals are an add-only record),
`docs/POLLER.md` (the arrival is written), `docs/BUCKETS.md`.

## Not in this ticket

Reading arrivals (B11, B12); arrivals with any result but `started` and `blocked`
(B23); moving people (B24).

## As built

- **Migration 028**, as the ticket, with:
  - **the backfill's bucket is the lead's first conversation's flow's,** not the
    antibiotics bucket by key - antibiotics for every lead today, as every flow is
    (026), but an arrival can then never name another bucket than its
    conversation's. The guard stays: each lead with a conversation, exactly one
    arrival;
  - **a trigger the ticket did not ask for,** `bucket_arrivals_conversation_matches`:
    an arrival's conversation must be its own lead's, in its own bucket (BUCKETS.md
    rule 6). A conversation that does not exist is left to the foreign key;
  - **the add-only triggers in `call_offers`' shape:** `bucket_arrivals_moved_once`
    refuses an update unless `moved_at` was empty and nothing else changes - every
    other column compared as one row, so a column added later is covered - and
    `bucket_arrivals_never_deleted` is `refuse_change()` itself;
  - **the newest-arrival index** is `(lead_id, arrived_at DESC, id DESC)` - with
    the id, the tie-break every "newest" in the app uses.
- **`startConversation` returns the conversation's id** (`RETURNING id`), which the
  arrival names. No caller had to change.
- **`db/arrivals.ts`:** `recordArrival(q, arrival)` and `ARRIVAL_RESULTS`. The
  arrival is dated by the database, `now()`.
- **The poller** writes it after the conversation, before any block, in the lead's
  transaction - `POLLER.md` rule 9. An arrival that cannot be written rolls the
  lead back; B06 counts the contact as failed and reads it again.
- **Not written for `dev:ask-again`'s second conversation** (`scripts/dev-ask-again.ts`):
  the lead's first arrival is still unmoved, so a second would be refused by
  `bucket_arrivals_one_unmoved` - which is the rule: asking again is not arriving
  again. Scripts' own leads have no arrival until B10.
- **Found for later tickets:**
  - a lead the old code takes in between 028's `migrate` and `up` has no arrival -
    B13's ticket now fills those in first, by 028's rule, while the columns they come
    from are there;
  - a lead the poller takes in from here is dated when it was taken in, up to a
    poll after its `createdAt` - and a poll walks newest first, so one poll's leads
    are dated in the reverse of their `createdAt`, milliseconds apart. Written into
    B11's ticket, which makes `arrived_at` "Received".
- **The upgrade check writes out 027's "Received"** rather than importing
  `RECEIVED_SQL`, which B11 moves to arrivals (`TESTING.md`, "Upgrade checks").
- **Seen failing first:**
  - the poller's tests on the old poller - four of the five new ones fail (the fifth,
    no arrival for a known phone, holds on both);
  - the upgrade check with the backfill taking the newest conversation, dating by
    `created_at`, or calling a suppressed conversation `started` - one fails each;
    without `LIMIT 1` the migration stops on `bucket_arrivals_one_unmoved`;
  - the live check with each trigger dropped (ten and six fail), the conversation
    check disabled (three), the poller writing no arrival or always `started` (two
    each).

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
