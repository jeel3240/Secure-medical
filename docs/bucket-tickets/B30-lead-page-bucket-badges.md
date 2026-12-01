# B30 · Lead page: the person's buckets

**Goal:** the lead page and the timeline page show every bucket the person has been
in, and the SMS box says which bucket's questions an agent's text would stop.

**Why:** `BUCKETS.md`, "One person, one lead": the same agent works a person across
buckets and must see all of them. Rule 2b - an agent's text stops the automated
questions - now stops a named bucket's (review, 2026-11-27).

**Depends on:** B09, B12 · **Size:** S · **Status:** Done 2026-12-01 - the person's
buckets as badges, and the SMS note naming the bucket, with more than one bucket ·
**Deploy note:** none.

## Build

- `backend/src/db/lead-detail.ts`: `buckets` - each bucket the person arrived in, from
  `bucket_arrivals`: key, name, whether it is the current one, whether it is held.
- `frontend/src/pages/workspace/LeadHeader.tsx` and
  `frontend/src/pages/LeadTimelinePage.tsx`: the buckets as small badges (the existing
  `Badge` component), the current one first; held marked "held". With one bucket, one
  badge.
- `frontend/src/pages/workspace/SmsCompose.tsx`: where it already works out that a
  text would stop the questions, the note names the bucket - short, in the page's
  style.

## Done when

- [x] `scripts/lead-detail-live-check.ts`: `buckets` for a lead with one, two, and a
      held bucket.
- [x] Frontend tests: the badges; the SMS note's bucket.

## Tests

The live check and the frontend tests.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md`, `docs/FRONTEND.md`, `docs/BUCKETS.md`.

## Not in this ticket

The queue (B27, B28).

## As built

- **The card** (`db/lead-detail.ts`): `buckets` - each bucket the person arrived in,
  from each one's newest arrival in `bucket_arrivals`, with its key and name,
  `current` (the bucket of the newest conversation, the card's) and `held` (that
  newest arrival held) - the current one first, then newest arrival first; and
  `bucketCount`, how many buckets there are. The current bucket is listed even with no
  arrival of its own (a conversation from before B09's backfill, or a test's), so the
  card never lacks the bucket it shows. Held means the newest arrival: held once and
  later back and started, it is held no longer.
- **Built differently - only with more than one bucket.** The ticket had one badge
  for one bucket; but with one bucket in all, every lead page would carry the same
  badge, and the queue's Bucket column (B27) and the timeline's bucket names (B12)
  already show buckets only when there is more than one. So the badges, the timeline
  page's Buckets row and the SMS note's bucket appear only then; today's pages are
  exactly as they were. With several buckets, a person in one gets its one badge.
  The rule is one function for every screen, `namesBuckets` (`lib/buckets.ts`); the
  queue's `showBuckets` reads it.
- **The badges** (`components/BucketBadges.tsx`): under the header's phone line, and
  as a Buckets row at the top of the timeline page's summary (`SummaryBuckets`) - the
  current one in the plain tone and first, the others quieter, a held one "Weight
  loss · held" in the warning tone. Seen in Chrome on a preview of the real header
  with three buckets and with one.
- **The SMS note** (`stopsWhat`, `SmsCompose.tsx`): "Sending stops the automated
  Weight loss questions for this lead" - the current bucket's, the only one whose
  questions run; with one bucket, or none current, the words it always had.
- **Tests:** `lead-detail-live-check` 33 to 40 - one bucket, back for a second, held
  in a second, held then back and started, the current one first under a newer
  arrival, none, a conversation with no arrival. Frontend: `BucketBadges.test.tsx`,
  5; `LeadHeader.render.test.tsx`, 6 - the header, the summary row, the SMS box's
  warning, each with several buckets and with one; `SmsCompose.test.ts` +3.
- **Seen failing first:** thirteen breaks, each failing a check - no bucket current;
  held never; the current one not first; the oldest arrival read; the current bucket
  left out without an arrival; the count always one; buckets named with one; the
  current badge quiet; held not marked; the SMS note naming a bucket with one, or the
  first bucket rather than the current; the warning's old words; the header without
  badges. The summary row had no test at first - it was made its own piece and given
  one.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
