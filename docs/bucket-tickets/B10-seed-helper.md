# B10 · One seed helper for tests and scripts

**Goal:** every live check, script and test that makes a lead does it through one
helper, which writes the lead, its conversation and its arrival as the app does.

**Why:** about fifteen scripts insert into `leads` directly and set `ezt_added_at` or
`source` to control a lead's age (survey, 2026-11-27: e.g. `scripts/end-to-end.ts`,
`retry-openers-live-check.ts`, `send-waiting-openers-live-check.ts`,
`queue-live-check.ts`'s `lead()`, `dev-auto-call.ts`, `speed-check.ts`). When B11 reads
age from arrivals, all of them would break, and B13 drops the columns they write.

**Depends on:** B09 · **Size:** M · **Status:** Done 2026-11-28 - every live check, the e2e and the speed check pass with their counts unchanged; the seed proved against the poller's rows · **Deploy note:** none - test
code only.

## Build

- `backend/scripts/seed.ts` (new): `seedLead(q, options)` - phone, names, source, when
  received, bucket (default antibiotics), conversation status and step, score and
  tier. Writes the lead, a conversation on the bucket's active flow and its arrival,
  in one transaction, the way the poller does; returns the ids. Typed, documented, no
  defaults that hide a field a check depends on.
- Every script and live check that inserts a lead moves to it (`grep` for `INSERT INTO
  leads` in `backend/scripts`). The e2e, `dev-auto-call.ts` and `speed-check.ts`
  included - `speed-check.ts` keeps its bulk `generate_series` load but writes
  arrivals alongside and stops writing `group_name`.
- Unit tests that build fake rows (`queue.test.ts`, `lead-detail.test.ts`,
  `timeline.test.ts`) are unaffected - they mock rows, not the database.

## Done when

- [x] `grep "INSERT INTO leads" backend/scripts` finds only `seed.ts` and upgrade
      checks seeding old shapes - and `speed-check.ts`'s bulk load, which Build keeps.
- [x] `scripts/live-checks.sh`, `npm run e2e` and `npm run speed -- 50000` all pass
      with no other change - the check counts unchanged, listed in *As built*.

## Tests

The whole live-check suite, the e2e and the speed check are the test of a test helper.

## Docs to update in the same commit

`docs/TESTING.md` (seed with `seedLead`).

## Not in this ticket

Any change to what a check proves.

## As built

- **`scripts/seed.ts`:** `seedLead(db, lead)` and, beside it, `seedConversation(db,
  leadId, spec)` - the ticket had one helper. Eight checks make a lead first and
  start its conversation later - after a robot call, or through `startFlow` - and
  their order is part of what they prove, so the second gives a lead made earlier
  its conversation and, the first time in a bucket, its arrival, dated by 028's rule
  (the lead's "Received"). A later one writes no arrival: asking again is not
  arriving again (B09). `startFlow` (`live-flow.ts`) starts through it, so every
  check that walks the real flow gets arrivals with no change of its own.
- **`conversation` is required** - `{ start }` through `startConversation`, a row
  as given, or `null` - so no check gets a conversation it did not ask for. A lead
  with none has no arrival, as 028 left them.
- **Times are the database's** (`'now'`, a `Date`, `{ ago }`, `{ in }`): the first
  arrivals check failed on a Docker clock a second off the laptop's (B09). The
  lead's `ezt_added_at`, its `created_at` and its arrival get the one moment, read
  from the database - `created_at` because the dialler reads it (`auto-dial.ts`).
- **`recordArrival` takes an optional `arrivedAt`** - the poller leaves it to the
  database's now; a seeded lead gives its own, since the add-only trigger refuses
  re-dating an arrival.
- **The queue check's twins** were made to arrive at once by an `UPDATE` of
  `ezt_added_at` afterwards, which an arrival does not allow: they are now seeded
  with one moment read from the database.
- **Converted:** 24 live checks, the e2e, `dev-auto-call.ts` (the fresh test lead,
  and `giveConversation` through `seedConversation` with the only bucket - B08's
  rule kept, so `bucket` takes an id as well as a key). Left: `dev-ask-again.ts`,
  which asks a lead again and so writes no arrival; the conversations checks add to
  an existing lead as history (the queue's older expired one); `startConversation`
  in the flows check, which is what it proves; the arrivals check's own arrivals.
- **The speed check** keeps its bulk load, writes each lead's arrival in one more
  statement, and no longer writes `group_name`.
- **Counts unchanged:** activity 58, admin-leads 59, admin 90, agent-sms 49,
  ai-agent 136, auto-calls 129, auto-dial 69, call-script 39, callbacks 30, calls
  140, claims 23, dispositions 60, flows 43, health 33, hold-offers 36, lead-detail
  30, lead-texts 16, presence 64, queue 102, read-flag 12, retry-openers 39,
  send-waiting-openers 43, timeline 36; the upgrade checks 10, 13, 12, 15; the e2e
  143. The one change: the arrivals check, 31 to 37, by a section that proves the
  seed - an open and a blocked lead seeded beside two the real poll took in, the
  rows the same; dated as received; `seedConversation`'s first and second.
- **Checked by hand too:** on kept copies of the queue, timeline and lead-detail
  checks' databases, every lead with a conversation has exactly its arrival, with
  the lead's date and source.
- **Speed at 50,000** - the baseline for B11, which moves these reads to arrivals:
  queue as it opens 82.6 ms, one tier 82.7, a name search 17.3, the last 7 days
  12.4; Admin > Leads first page 83.1, one status 160.4, a late page 125.1, a name
  search 15.3, one call result 36.8, Seri's call backs 35.0; the lead card 1.9, its
  timeline 3.1, a reply 3.0; My Callbacks 0.9, Overview 22.7, Configuration 8.8
  (medians, ms).
- **Seen failing first:** the seed always writing `started`, `seedConversation`
  writing no arrival, the lead's row not dated as received - the new arrivals
  section fails one, two and one.
- **Found for B13:** `RUNNING.md`'s sample query, and the seed, write or read the
  two columns it drops - added to its ticket.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
