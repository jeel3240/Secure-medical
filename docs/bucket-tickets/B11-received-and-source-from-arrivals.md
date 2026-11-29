# B11 · "Received" and "Source" from arrivals

**Goal:** a lead's "Received" date and its "Source" come from its newest arrival, so a
person who comes back for a new bucket counts as new today.

**Why:** decision 3, Jeel 2026-11-27 (`BUCKETS.md`): "Received" is the newest arrival.
Today it is `leads.ezt_added_at` through `RECEIVED_SQL` (`backend/src/db/lead-state.ts`)
and its copy `ARRIVED_AT` (`backend/src/worker/send-waiting-openers.ts`); the source is
`leads.source`.

**Depends on:** B10 · **Size:** M · **Status:** Done 2026-11-28 - every reader on the newest arrival; at 50,000 leads the queue and Admin > Leads within 20% (the first page +10%), five of their reads faster · **Deploy note:** none - 029 adds indexes only.

## Build

- `db/lead-state.ts`:
  - `RECEIVED_SQL` - the newest arrival's `arrived_at` among arrivals that `started` or
    were `held`, falling back to `leads.created_at` for a lead with none. A re-delivery
    to someone mid-flow (`mid_flow`), a block or a wrong number does not make them
    "new";
  - `SOURCE_SQL` - that same arrival's `source`.

  Found by B09: an arrival from 028's backfill is dated with the lead's "Received"
  of before, so those read the same. One the poller writes is dated when it took
  the lead in - up to a poll after the contact's `createdAt` - and a poll walks
  newest first, so one poll's leads come out in the reverse of their `createdAt`,
  milliseconds apart; decide whether "newest" needs the `createdAt` as a tie-break.
  A lead the old poller took in during 028's deploy has no arrival until B13 fills
  it in: it falls back to `created_at`, with no source.
- Every reader moves to them, no copies (`grep`):
  - `send-waiting-openers.ts` - `ARRIVED_AT` deleted, `RECEIVED_SQL` used;
  - the queue (`db/queue.ts`: the source filter, counts and list);
  - Admin > Leads (`db/leads.ts`: the filter, the row, `listLeadSources` - the distinct
    sources of arrivals);
  - the lead card (`db/lead-detail.ts`);
  - My Callbacks (`db/callbacks.ts`);
  - Overview (`db/admin-overview.ts`), the retry (`db/openers-never-sent.ts`).
- Indexes: whatever the speed check shows the new reads need (the arrival index from
  B09 first); `idx_leads_received` (013) stops being used - dropped in B13, not here.
- `scripts/speed-check.ts`: arrivals in its load (B10), and no other change.

## Done when

- [x] `scripts/queue-live-check.ts`, `admin-leads-live-check.ts`,
      `lead-detail-live-check.ts`, `callbacks-live-check.ts`, `admin-live-check.ts`: a
      lead whose newest started-or-held arrival is today reads as received today and
      sorts as new; one with only a `mid_flow` re-arrival keeps its earlier date; a lead
      with no arrival falls back to `created_at`; the source shown and filtered is the
      newest arrival's.
- [x] `scripts/send-waiting-openers-live-check.ts` passes with `ARRIVED_AT` gone.
- [x] `npm run speed -- 50000`: every screen's timing before and after, in *As built*.
      If the queue or Admin > Leads is more than 20% slower, stop and bring the numbers
      to Jeel before merging.

## Tests

The live checks above and the speed check.

## Docs to update in the same commit

`docs/QUEUE.md` (what "Waiting" counts from), `docs/ADMIN-LEADS.md` ("Received",
"Source"), `docs/AGENT-WORKSPACE.md` (the card's age and source), `docs/ADMIN.md`
(Overview's count), `docs/POLLER.md` (the resend's window), `docs/LEAD-FLOW.md`,
`docs/BUCKETS.md`.

## Not in this ticket

The timeline's "received" events (B12); dropping the old columns (B13).

## As built

- **One rule, three forms** (`db/lead-state.ts`), all from one order,
  `receivedOrder` - the ticket had two fragments. With only a look-up per lead, the
  first speed run had the queue's last 7 days at 31 ms against 12, and Admin >
  Leads' first page at 145 against 83: no index on the lead row can order or
  window by an arrival. So:
  - `RECEIVED_SQL`, `SOURCE_SQL` - one lead's, looked up: the queue's couple of
    thousand, the card, My Callbacks, the timeline, the retry and the resend;
  - `RECEIVED_JOIN`, with `JOINED_RECEIVED_SQL` and `JOINED_SOURCE_SQL` - every
    lead's in one pass over the arrivals: Admin > Leads and its dropdown;
  - `receivedSinceSql(at)` - the leads received since a moment, from the arrivals
    since then: the queue's and Admin > Leads' window, Overview's Leads in.

  `scripts/received-live-check.ts` (new) proves they agree for every lead and at
  every window's edge, and that each reads its index.
- **A lead whose only arrival is `blocked` reads that arrival**, not `created_at` as
  the ticket had it: an opted-out lead would have lost its source on Admin > Leads.
  The order is: one that made the person new (`MAKES_NEW`, `db/arrivals.ts` -
  `started`, `held`), then the newest, then the higher id. No arrival at all still
  falls back to `created_at`, with no source.
- **No tie-break on `createdAt`**, as the ticket asked to decide: a poll's leads are
  dated milliseconds apart, so none are equal, and a person moved into a second
  bucket keeps the contact's first `createdAt`, so it could not order them. One
  poll's leads sort in the reverse of their `createdAt` - at most a poll, 30
  seconds, apart.
- **Admin > Leads is one statement** - `s`, `grouped`, `page` - in place of the
  counts and then the page. The page had run in `idx_leads_received`'s order and
  read only fifty leads; now each page sorts every lead under its filters, and in
  one pass with the counts a filter is worked out once, not twice. The dropdown
  lists the sources leads show (`listLeadSources`), not every source an arrival has
  had.
- **Migration 029, indexes only:** `bucket_arrivals_received_idx` - the order above,
  with `result` and `source` included, since without `result` Postgres read every
  row to work out the order's first term - in place of 028's
  `bucket_arrivals_lead_newest_idx`, which nothing read; and
  `bucket_arrivals_arrived_idx` for the window. `idx_leads_received` stays for B13.
- **The timeline's "Lead received"** reads `RECEIVED_SQL` and `SOURCE_SQL` too, so it
  agrees with the card until B12 shows each arrival.
- **Seed:** `seedArrival` - a later arrival at a time of the check's own, the one
  before it marked moved - and `arrival: false`, a lead with a conversation and no
  arrival (`TESTING.md`, "Seeding a lead").
- **Speed at 50,000 leads**, the code before (`dev`) and after, two rounds each,
  alternated on the same laptop (medians, ms; the second round after was noisier
  everywhere - the lead card, unchanged, read 4.1 against 2.1):

  | Read | Before | After |
  |---|---|---|
  | Queue as it opens | 79.2, 83.5 | 83.3, 86.7 |
  | Queue, one tier | 81.5, 81.7 | 84.3, 84.4 |
  | Queue, a name search | 10.0, 10.6 | 9.7, 10.4 |
  | Queue, the last 7 days | 12.9, 14.7 | 8.8, 7.0 |
  | Admin > Leads, first page | 85.0, 83.2 | 91.9, 93.0 |
  | Admin > Leads, one status | 155.8, 156.4 | 93.7, 100.1 |
  | Admin > Leads, a late page | 121.4, 124.3 | 96.6, 114.4 |
  | Admin > Leads, a name search | 15.8, 15.4 | 12.1, 11.7 |
  | Admin > Leads, one call result | 35.9, 36.9 | 37.6, 42.4 |
  | Admin > Leads, Seri's call backs | 34.0, 35.0 | 33.1, 34.1 |
  | The lead card | 2.0, 2.0 | 2.1, 4.1 |
  | Its timeline | 3.1, 2.9 | 3.1, 5.0 |
  | A reply from the lead | 2.9, 2.6 | 2.9, 4.5 |
  | My Callbacks, today | 0.9, 0.9 | 1.0, 1.7 |
  | Admin > Overview, 30 days | 24.1, 24.1 | 27.3, 36.6 |
  | Admin > Configuration | 9.5, 8.8 | 8.7, 8.5 |

  Nothing on the queue or Admin > Leads is past 20%: the first page about 10%, one
  call result about 10%, the rest level or faster.
- **Counts:** queue 102 to 113, admin-leads 59 to 73, lead-detail 30 to 33,
  callbacks 30 to 33, admin 90 to 93, and `received-live-check` 16, new;
  send-waiting-openers 43, unchanged with `ARRIVED_AT` gone; every other check and
  the e2e's 143 unchanged.
- **Seen failing first:** eight breaks, each failing at least one new check - the
  "new first" term dropped; the fallback reading `ezt_added_at`; the window taking
  any recent arrival; the window forgetting a lead with no arrival; the joined form
  taking the oldest; ties to the lower id; the source read from the lead row; the
  dropdown from every arrival.
- **Found:** `db/arrivals.ts` said today's poller writes "the first two" results -
  it writes `started` and `blocked`; corrected.
- **For B13:** the B11 checks that set `ezt_added_at` to show it is not read -
  queue, Admin > Leads, the lead card, Overview, `received-live-check` - lose those
  lines with the column; added to its ticket.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
