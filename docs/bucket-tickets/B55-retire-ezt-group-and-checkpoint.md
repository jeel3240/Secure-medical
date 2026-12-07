# B55 · `EZT_GROUP` and the old checkpoint retired

**Goal:** once production's switch-over is done, what only it needed goes:
`EZT_GROUP`, the fill of antibiotics' main group from it, the old checkpoint and
overlap settings, and the switch-over's own code.

**Why:** B25 could not remove them in the deploy that brings it (Jeel, 2026-12-03;
`BUCKETS.md`, Decisions). Production's first cycle after Phase 8's deploy fills
antibiotics' main group from `EZT_GROUP` (B21), and the switch-over reads
`ezt_poll_checkpoint` until it finishes, then keeps its value in
`bucket.switched_over`. Once both are seen done on production (B46), nothing reads
any of them again: a bucket made later is never switched over (042's default), and
every bucket's group is set by `npm run bucket -- group`.

**Depends on:** B25, B46 · **Size:** S · **Status:** Waits on the Phase 8 deploy
(B46) · **Deploy note:** **a later deploy than B46**, after production's
`bucket.switched_over` is in the activity log and antibiotics' group is set.

## Build

- **Migration:** the `ezt_poll_checkpoint` and `poll_overlap_minutes` rows deleted.
  It stops, changing nothing, unless every bucket's `switched_over_at` is filled
  and, where the checkpoint row exists, a `bucket.switched_over` record holds its
  value - so the row is never the only record of it (018's pattern).
- `backend/src/db/poll-state.ts`: `EZT_CHECKPOINT_KEY`, and `LAST_READ_AT_SQL`'s
  fallback to the checkpoint row's `updated_at` - `ezt_last_read_at` alone.
  `backend/src/db/health.ts`: `checkpointValue` gone from the poller check.
- The switch-over's code: `switchOverBucket` (`worker/poller.ts`),
  `db/switch-over.ts`, `core/switch-over.ts` and their tests, `switchingOver`,
  `fromBefore` and `switchedOver` on `BucketPoll` and `poll.tick`, the
  `bucket.switched_over` log line. `buckets.switched_over_at` stays - the record of
  when it finished - and the two activity actions stay in `ACTIVITY_ACTIONS`, as
  past rows carry them.
- `EZT_GROUP`: `config.ezt.group`; `checkBucketGroups`' `envGroup`,
  `ENV_GROUP_BUCKET`, `GroupsLook`'s `filled` and `notFilled`; `groupsLogLines`'
  `bucket.group_set` and `bucket.group_not_filled`; the worker's line in
  `docker-compose.yml`; production's `.env`, by Jeel on the server. `bucket.group_set`
  keeps `via: 'environment'` among its documented values: past rows carry it.

## Done when

- [ ] An upgrade check: on a database switched over, with the checkpoint in
      `bucket.switched_over`, the two rows deleted and nothing else changed; with a
      bucket's switch-over unfinished, or the checkpoint's value in no record, the
      migration stops and changes nothing.
- [ ] `scripts/health-live-check.ts` and `scripts/admin-leads-live-check.ts`: the
      last read from `ezt_last_read_at` alone.
- [ ] `grep -rn EZT_GROUP` finds only dated notes in docs.
- [ ] `npm test`, `scripts/live-checks.sh`, `npm run e2e` pass.

## Tests

The upgrade check, the health and Admin > Leads live checks, every live check, the
e2e.

## Docs to update in the same commit

`docs/POLLER.md` (the switch-over a record; "Not done" loses the line),
`docs/ENVIRONMENT.md` (`EZT_GROUP` gone), `docs/SCHEMA.md` (the two `settings` rows,
`switched_over_at`), `docs/LOGGING.md` (`bucket.group_not_filled`,
`bucket.switched_over`, `poll.tick`'s fields), `docs/AUDIT.md`, `docs/DEPLOY.md`,
`docs/TESTING.md`, `docs/WORKFLOW.md`, `docs/BUCKETS.md`, `.env.example`.

## Not in this ticket

The switch-over itself (B25); watching it on production (B46).

## As built

*Empty until the ticket is done.*

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
