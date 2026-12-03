# B24 · The two-group read

**Goal:** the poller reads everyone in each bucket's main group, takes each one in, and
moves them to the "- In app" group - finding people by group membership, never by date.

**Why:** a contact already on EZ Texting keeps its `createdAt` when it joins another
group (tested 2026-11-27, `EZTEXTING-API.md`), so the date-based poller can never see
a returning person. `BUCKETS.md`, "Finding people: two groups per bucket".

**Depends on:** B06, B14, B17, B20, B21, B23, B28, B33, B34 · **Size:** M ·
**Status:** Done 2026-12-03 · **Deploy note:** **deploys with B25, never alone** -
without the switch-over, the first read would text every old contact in the
antibiotics group. No migration.

## Build

`backend/src/worker/poller.ts`, `pollOnce`, rewritten:

- for each bucket with its main group set and not missing (B21: `ezt_group_id`, and
  `ezt_group_missing_since` empty - the cycle's look at the groups runs first, so the
  name read is the account's now), in bucket id order (decision 6: when one person
  arrives in two buckets in one read, the lower id takes them and the other holds
  them, because the first `takeIn` has already started a conversation):
  1. read every contact in the main group - all pages at 200, the source filter as
     today, membership re-checked by the group's **id** (`groups[]`);
  2. per contact, isolated (B06): `takeIn`; the first question if owed; then
     `moveContact` to the in-app group - from `ensureInAppGroup` (B21), found or
     created once, before the first move - and `moved_at` filled;
  3. a contact still in the main group whose arrival in this bucket is unmoved: only
     the move is retried - never a second arrival, never a second text;
  4. a 429 ends the moves for this cycle; the rest go next time.
- No checkpoint and no `createdAt` cutoff - B25 removes them.
- `poll.tick`'s stats per bucket (`bucketId`, read, taken in, held, moved, failed).
- `src/worker/poller.test.ts` rewritten: the checkpoint and overlap cases go; new cases
  for the read, the move, the retry, the isolation and the bucket order.

## Done when

- [x] `src/worker/poller.test.ts`: every case above, with the client mocked.
- [x] `scripts/poller-live-check.ts` (new; the real `pollOnce` against a real
      database, the client replaced as `activity-live-check.ts` does): a new contact
      taken in, texted and moved; a returning person held or started by B22's rules;
      an unmoved arrival moved on the next cycle without a text; two buckets in one
      read.
- [x] `npm run e2e` passes, driving this poller for both buckets: its steps 21-27
      (B43) read the test bucket's group through `pollOnce` - the script's
      `eztGroup` stub answering per group - in place of handing each contact to
      `takeInContact`; step 22's check that the poller refuses with two buckets
      becomes a read of both, each contact moved.

## Tests

The unit tests and the new live check.

## Docs to update in the same commit

`docs/POLLER.md` (rewritten: a cycle, why each piece is there, what it never does),
`docs/LOGGING.md`, `docs/EZTEXTING-API.md` (the poller's calls), `docs/LEAD-FLOW.md`,
`docs/TESTING.md` (the end-to-end script's intake), `docs/BUCKETS.md`.

## Not in this ticket

The switch-over and `EZT_GROUP` (B25); the texts switch (B26).

## As built

- **The order for each person:** taken in, texted when owed, moved, then the arrival
  marked moved (`takeInAndMove`). A move that fails leaves them in the main group
  with the arrival unmoved, so the next read only retries the move. Everyone taken
  in is moved - blocked, held, a wrong number and mid-flow too - so the main group
  holds only people not yet taken in.
- **The whole group read before anyone is moved** - every page at 200, a stop at 50
  pages - since moving people out while paging shifts the pages. Membership by the
  main group's id; each phone once.
- **Built beyond the ticket - settling.** After a whole read, every unmoved arrival
  in the bucket of a person not in the group is marked moved (`settleArrivals`). An
  unmoved arrival is what makes the next read "only move" someone; left behind by a
  move whose mark failed, or a person taken out of the group by hand, it would turn
  a later return into a silent move - never taken in, never texted. It also fills
  `moved_at` for old arrivals whose contacts left the group, part of what B25 asked
  for. `moved_at` now means "no longer waiting to be moved" (`SCHEMA.md`).
- **The in-app group** is asked for before a bucket's first move, once a poll, not
  for an empty group (`ensureInAppGroup`). One that cannot be had stops that
  bucket's read (`poll.bucket_failed`), not the poll.
- **A 429 anywhere** - a read, the in-app group, a move - stops the whole poll, not
  only the moves: the limit is the account's, so the next bucket's read would 429
  too. A 429 on a first question is a refused send as before; the retry sends it.
- **`poll.tick` one line a bucket** (`bucketId`, `moved`, `settled`, `whole` added),
  none with no bucket to read; new `poll.move_failed`, `poll.bucket_failed`,
  `poll.rate_limited`. `poll.failed` is now only the database failing.
- **When the read is recorded:** a bucket's group read, or no bucket to read - the
  worker is alive, and B21's `groups` check says why nobody is read. Not when every
  read failed.
- **Gone:** the checkpoint and overlap code, `assertNewestFirst`, `overlapMinutes`,
  `takeInContact` (the e2e reads both buckets now), `isInGroup` and `findGroup`
  (`groupWithId` in their place). The checkpoint row is left as the old read wrote
  it, for B25. `onlyBucket` stays, for the dev scripts.
- **A stand-in account, `scripts/fake-ezt.ts`**, for every check that runs the real
  poller: groups and contacts behaving as EZ Texting does, `install()` in place of
  the client's calls, and an `http` side the e2e uses so the real client's reads,
  group calls and moves run against it. The arrivals and activity checks moved onto
  it; `bucket-template-live-check`'s gate is now "not read with no group set".
- **Counts:** backend unit tests 2151 to 2148 - the poller's 36 rewritten as 33;
  `poller-live-check` new, 35; `arrivals-live-check` 70 to 71; `bucket-template` 15
  to 16; all 40 live checks pass; the e2e 207 to 214.
- **Not tried on the EZ Texting test account** as a whole read - the move itself was
  (B20), and B45 walks it with Jeel. Not run there because the account is
  production's too, and the read takes in, texts and moves.
- **Left as found:** `POLLER.md` is about 615 lines, past `DOCS.md` rule 7's 600 -
  its opener retry and resend sections could be a doc of their own; left for later.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
