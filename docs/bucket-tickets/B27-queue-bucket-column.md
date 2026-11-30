# B27 · Queue: Bucket column and filter

**Goal:** agents see each lead's bucket in the queue and can filter by it.

**Why:** `BUCKETS.md`, "What follows the lead's bucket": one queue for everyone, with
a Bucket column and a Bucket filter.

**Depends on:** B07 · **Size:** M · **Status:** Done 2026-11-30 - the queue's Bucket
column and filter, shown with more than one bucket · **Deploy note:** none.

## Build

- `backend/src/db/queue.ts`:
  - each row's `bucket` - `{ key, name }` of the newest conversation's flow's bucket;
  - a `bucket` filter (a list of keys) beside the source filter in the page filters;
  - counts per bucket, worked out like the source counts (each ignoring its own
    filter);
  - the list of buckets, for the filter.
- `backend/src/api/leads.ts`: `bucket` parsed with `parseList`, checked against the
  known keys - an unknown key is 400 `invalid_bucket`.
- Frontend:
  - `frontend/src/api/leads.ts`: the types;
  - `frontend/src/pages/QueuePage.tsx`: a Bucket column after Lead and a Bucket
    filter beside Source. **Both shown only when there is more than one bucket** -
    with one, the screen is exactly today's.
- The status column and its tags are unchanged (B28 adds the new one).

## Done when

- [x] `scripts/queue-live-check.ts`: a lead's bucket is its newest conversation's;
      the filter keeps only that bucket's leads; the counts; an unknown key refused.
- [x] `src/api/__tests__` (the queue route): `invalid_bucket`.
- [x] `frontend/src/pages/QueuePage.test.tsx` (renamed from `.ts` to render the
      page): the column and filter hidden with one bucket, shown with two.
- [x] `npm run speed -- 50000`: the queue's timings - numbers in *As built*.

## Tests

The live check, the route and page tests, the speed check.

## Docs to update in the same commit

`docs/QUEUE.md` (columns and filters), `docs/FRONTEND.md`, `docs/BUCKETS.md`.

## Not in this ticket

The **Needs review · 2 buckets** tag (B28); Admin > Leads (B29).

## As built

- **The bucket** is looked up for each queued lead in `q` - its newest
  conversation's flow's bucket key - as the tier's place is, not joined in `BASE`
  (B01 found a join there changed the plan for the whole statement). The page's rows
  add its name. `grouped` counts by tier, source and bucket, and carries every
  bucket in the order made.
- **`buckets` lists every bucket**, not only those in view: the screen decides from
  it whether to name buckets at all, and a list of those in view would make the
  column come and go as the queue changes. Each is counted ignoring the bucket
  filter and following tier and source; the tier pills, the total and the sources
  follow the bucket filter.
- **The route checks a key against the table** (`bucketKeys`, `db/queue.ts`) - buckets
  are rows, so there is no list in the code as for tiers - and reads it only when a
  bucket is asked for. Keys are taken in any case.
- **The select** reads "Weight loss (3)", each bucket's count; the cell is the
  bucket's name, plain, after Lead.
- **Speed** at 50,000 leads, dev and the branch on the same database, two rounds: as
  it opens 90.9 and 89.0 ms before, 89.4 and 90.2 after; one tier 92.1 and 91.2,
  90.2 and 88.5; one bucket, new to the speed check, 89 to 98.
- **Counts:** `queue-live-check` 121 to 132; the route test 27 to 31; the page test
  4 to 8.
- **Seen failing first:** nine breaks, each failing a check - every lead's bucket
  antibiotics; the filter ignored; the bucket counts ignoring the other filters; the
  tier counts, or the sources, ignoring the bucket filter; an unknown bucket let
  through; buckets named with one bucket; the chosen bucket never asked for.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
