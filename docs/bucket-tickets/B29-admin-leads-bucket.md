# B29 · Admin > Leads: Bucket column and filter

**Goal:** Admin > Leads shows each lead's bucket, filters by it, and counts held
people under Needs review.

**Why:** `BUCKETS.md`, "What follows the lead's bucket"; decision 1 (Jeel,
2026-11-27): held people count under Needs review.

**Depends on:** B07, B28 · **Size:** S · **Status:** Done 2026-12-01 · **Deploy note:** none - no migration; with one bucket nothing changes for anyone.

## Build

- `backend/src/db/leads.ts`: the row's `bucket`; a `bucket` filter in `buildFilters`;
  the bucket list for the dropdown; `STATUS_SQL` reads `needs_review` for a held person
  (`HELD_SQL`, B28), at its place in the order.
- `backend/src/api/admin/leads.ts`: `bucket` parsed and checked - 400
  `invalid_bucket`.
- `frontend/src/pages/admin/LeadsPage.tsx`: a Bucket column and filter, shown only with
  more than one bucket; `frontend/src/lib/leads-view.ts`: `bucket` kept in the address
  and **validated** against the known buckets (the source filter is not validated
  today - this one is).

## Done when

- [x] `scripts/admin-leads-live-check.ts`: the bucket, the filter, a held person under
      Needs review.
- [x] Route test: `invalid_bucket`.
- [x] `frontend/src/lib/leads-view.test.ts`: `bucket` read, written, validated;
      `LeadsPage` tests: hidden with one bucket.
- [x] `npm run speed`: Admin > Leads' timings.

## Tests

As above.

## Docs to update in the same commit

`docs/ADMIN-LEADS.md`, `docs/FRONTEND.md`, `docs/BUCKETS.md`.

## Not in this ticket

Any other status change.

## As built

- **The status** (`STATUS_SQL`, `backend/src/db/leads.ts`): `needs_review` when
  `TWO_BUCKETS_SQL` (B28) holds and `HELD_SQL` does not - held for a second bucket,
  nobody has picked them up since, and nobody holds them now. `HELD_SQL`, an active
  agent holding the lead, is exported from `lead-state.ts` for it.
- **Built differently - its place: second, after Opted out, before Closed and
  Working.** The ticket put it at a review's place, below both. The queue lets a
  held person in closed or worked - the arrival came after (B28) - so an agent who
  held them as they arrived and then closed the first bucket would have left them
  Closed here while the queue tagged them **Needs review · 2 buckets**, and one who
  noted them and let go, Working. The Closed and the work were the first bucket's.
  Someone holding them now reads Working, as the queue says Working – name; a
  number on the DNC list reads Opted out. After a pick-up they read what they would
  have anyway: picked up and let go untouched, Answering again.
- **The bucket** is the newest conversation's, by its flow - the queue's rule (B27)
  - looked up for the page's fifty rows; null, "-", for a lead with no conversation.
  A held person reads their first bucket: held, they have no conversation in the
  new one - the lead page shows both (B30). The filter, in `s`, is the newest
  conversation's flow among the buckets' flows, looked up once, so it narrows the
  tab counts as every filter but the status does. `listLeadBuckets` lists every
  bucket in the order made - not only those in view, so the column does not come
  and go - returned as `buckets` beside `sources`.
- **The route**: `parseBuckets` (`api/filters.ts`), taken out of the queue's route
  and shared - keys in any case, several by commas, checked against the table, 400
  `invalid_bucket` naming the buckets there are. Every other filter is checked
  before anything is read.
- **The screen**: a Bucket column after Lead and a filter after Source - "All
  buckets", then each by name, no counts, as Source and Call have none - only with
  more than one bucket (`namesBuckets`).
- **The address**: `bucket` read, written and checked against the buckets the
  server lists (`readLeadsView`'s `buckets`). **Built beyond the ticket - the page
  learns the buckets only from its answer**, so a bucket in the address is held back
  from the first request, kept in the address meanwhile, and asked for once they are
  known; the first answer, without it, is not shown - the spinner stays until the
  bucket's own list lands, so no list flashes. An address without a bucket costs
  nothing extra; Back from a timeline with one chosen costs one more request. One
  that is not a bucket reads as every bucket and never reaches the server.
- **Built beyond the ticket - `frontend/src/api/leads.test.ts`**: nothing checked
  what the screen sends, so dropping the `bucket` parameter went unseen by every
  test.
- **Corrected in `ADMIN-LEADS.md`**: the response's types are copied in
  `frontend/src/api/leads.ts`, not `api/admin.ts`.
- **Speed** at 50,000 leads, one person in a hundred held, dev and the branch in turn
  on one database, four rounds each, the medians, on a busy machine: the first page
  97.1 and 98.1 ms, one status 95.5 and 96.4, a late page 101.2 and 102.9, a name
  search 12.0 and 12.3, one call result 19.5 and 20.2, Needs review 96.2 and 95.8.
  One bucket 101 with every lead in it, 34 with none. The held set is read once per
  statement, through migration 038's two indexes.
- **Counts:** `admin-leads-live-check` 90 to 120; the route test 25 to 32; jest
  2179 to 2186; `leads-view.test.ts` 5 to 8; `LeadsPage.test.tsx` new, 6;
  `api/leads.test.ts` new, 2; vitest 513 to 524. Every live and upgrade check, 35,
  passes; the e2e 144 of 144; the Docker build. The page seen in Chrome with two
  buckets and fake answers: the column after Lead, the filter after Source, a
  hyphen for a lead with no conversation.
- **Seen failing first:** 24 breaks, each failing a check - held people not under
  Needs review; held at a review's place, or below Closed only; held above Opted
  out; someone holding them not kept Working; a deactivated agent's claim counted as
  holding; the filter ignored; the filter matching any conversation, not the newest;
  the row's bucket from the first conversation, or never returned; the list in
  another order; an unknown bucket let through; keys taken only as typed; the bucket
  not handed on; the buckets not returned; the buckets read before the other filters
  are checked; the address's bucket not checked, not written, or dropped while the
  buckets are unknown; a bucket in the address sent unchecked; the held-back answer
  shown; buckets named with one bucket; the chosen bucket never asked for; the
  bucket not sent.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
