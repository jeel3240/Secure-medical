# B25 · The switch-over

**Goal:** the first time a bucket is read the new way, everyone already in its main
group is moved to "- In app" **without a text**, and the old date-based settings and
`EZT_GROUP` go - the switch-over built here, their removal split off to B55 (As
built).

**Why:** the antibiotics group holds every lead the app has ever taken in, and older
contacts it never took in. B24 alone would text all of them. `BUCKETS.md`, "The
switch-over".

**Depends on:** B24 · **Size:** S · **Status:** Done 2026-12-03 · **Deploy note:**
**deploys with B24.**

## Build

- **Migration:** `buckets.switched_over_at` (empty until done).
- In `pollOnce`, before a bucket's normal read (`pollBucket`, B24), while its
  `switched_over_at` is empty - antibiotics only: a bucket made after it never
  needs one, so the migration leaves only antibiotics' empty:
  - `ensureInAppGroup` (B21) - "Antibiotics - In app" is made here, after the
    client's OK;
  - every contact in the main group is moved to "- In app" without a text, except a
    contact newer than the old `ezt_poll_checkpoint` - that one is taken in as usual,
    so nobody arriving at that moment is lost;
  - every arrival in the bucket from before has its `moved_at` filled - otherwise an
    unmoved backfilled arrival would stop a real return from ever being texted. B24's
    settling (`settleArrivals`) does it for everyone no longer in the group after a
    whole read; the switch-over does it for those it moves;
  - `ezt_poll_checkpoint` is the date-based read's last value: B24 neither reads nor
    writes it;
  - in batches per cycle, at the rate B20 measured; `switched_over_at` set when the
    group holds no one from before;
  - recorded as `bucket.switched_over`, keeping the counts moved and taken in, and the
    old checkpoint's value - the only record of it.
- **Migration** (a later deploy, after the switch-over is seen done): the
  `ezt_poll_checkpoint` and `poll_overlap_minutes` rows deleted.
- `EZT_GROUP` retired: `backend/src/config.ts`'s required list; `docker-compose.yml`;
  `.env.example`; `scripts/live-checks.sh`; `scripts/activity-live-check.ts`. B21's
  filling of antibiotics' main group from `EZT_GROUP` (`checkBucketGroups`' `envGroup`,
  `ENV_GROUP_BUCKET`, `bucket.group_not_filled`) is removed once every environment's
  antibiotics group is set.

## Done when

- [x] `scripts/poller-live-check.ts`: a group holding old leads, old contacts the app
      never took in, and one contact newer than the checkpoint - after the switch-over,
      only the new one was texted; everyone was moved; every old arrival has
      `moved_at`; `switched_over_at` set; the record kept.
- [x] The switch-over runs once: a second cycle does nothing of it.
- [ ] `grep EZT_GROUP` finds only dated notes in docs - moved to B55: the fill that
      reads it stays for production's first cycle (As built).
- [x] `npm test`, `scripts/live-checks.sh`, `npm run e2e` pass without `EZT_GROUP` set.

## Tests

The live check, the suite without the variable.

## Docs to update in the same commit

`docs/POLLER.md` (the switch-over; the checkpoint retired), `docs/ENVIRONMENT.md` (`EZT_GROUP` retired), `docs/RUNNING.md` (where it names `EZT_GROUP`), `docs/AUDIT.md`
(`bucket.switched_over`), `docs/LOGGING.md`, `docs/SCHEMA.md`, `docs/WORKFLOW.md`,
`docs/BUCKETS.md`.

## Not in this ticket

Watching it on production (B46).

## As built

- **`EZT_GROUP` made optional, not removed; its removal and the checkpoint's split
  off to B55** (Jeel, 2026-12-03). Production's antibiotics group is filled from
  `EZT_GROUP` by the worker's first cycle after Phase 8's deploy (B21), and the
  switch-over reads the checkpoint until it finishes: removing either in the same
  deploy would mean setting the group by hand on the server, or losing the
  checkpoint before it is recorded. So `config.ts` no longer requires it, the api
  is no longer passed it, `.env.example`, `live-checks.sh`, the checks and the e2e
  run without it - the fill reads it when set. B55, after B46: the fill,
  `EZT_GROUP`, the two `settings` rows, and the switch-over's code.
- **042 leaves antibiotics' switch-over to run only on a database with a past** - a
  lead, or the old checkpoint. Every other bucket is filled, and the column
  defaults to now, so a bucket made later never needs one - nor a new server, or a
  scratch database, which never read a group the old way: its people are taken in
  as on any read. Every live check and the e2e meet no switch-over; the poller's
  live check sets one up as production has it.
- **Each cycle reads only the pages it needs**, newest first, until more people
  from before are found than it moves, not the whole group - a group of thousands
  is not read whole every 30 seconds while it is moved 25 at a time. It is
  finished only on a read that reached the group's end with everyone from before
  it found moved.
- **25 a cycle** (`SWITCH_OVER_BATCH`): 50 requests every 30 seconds, about 100 a
  minute with the page read - half the account's 200, so production's texts and
  reads go on beside it. 5,000 from before take 200 cycles, under two hours.
- **Recorded each cycle as well as at the end**: `bucket.switch_over_moved` - the
  counts moved and taken in, the two groups - for each cycle that did something,
  and `bucket.switched_over` once, its totals summed from those, with the old
  checkpoint's value and the old arrivals settled, in the transaction that fills
  `switched_over_at`. The totals have to outlive a worker restart mid-switch-over,
  and each cycle's moves are an action on the client's account. Who was moved is
  not kept: most the app never took in; the arrival of each lead moved is marked.
- **A contact newer than the checkpoint that the old poller had taken in all the
  same** - the checkpoint held back behind a contact that failed (B06) - still has
  its backfilled arrival unmoved, so `takeIn` skips it and it is only moved: never
  texted twice. Proved in the live check.
- **No checkpoint, or one that is not a time**: everyone is from before - nobody
  taken in by the switch-over, never texted by mistake. With 042's rule that is
  only a database with leads but no checkpoint.
- **Not run on the EZ Texting test account**: it holds production's Antibiotics
  group, and the switch-over moves people. The stand-in account (`fake-ezt.ts`)
  runs it; B45 walks the whole read with Jeel, B46 watches it on production.
- **Someone the partner adds back during the switch-over is moved without a text** -
  an existing contact keeps its `createdAt`, older than the checkpoint. Only while
  it runs; written in `POLLER.md`, "Not done".
- Tests: 2166 unit tests (the switch-over's 10 and its rules' 8 new), all 41 live
  checks - the poller's 47 and `switch-over-upgrade-check`, new, 9 - and the e2e,
  215 checks, all run without `EZT_GROUP`; `docker compose build api worker`.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
