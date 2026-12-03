# B21 · Bucket groups

**Goal:** each bucket knows its main EZ Texting group and its in-app group, "<main
group> - In app", by id and name; antibiotics' main group is filled in by itself from
`EZT_GROUP`, once.

**Why:** `BUCKETS.md`, "Finding people" and decision 8 (Jeel, 2026-11-27: the second
group is created by the app, once per bucket). A migration cannot read `.env`, and
dev and production use different groups. EZ Texting ignores `filters[groupId]`
(`EZTEXTING-API.md`), so the poller filters by name - a renamed group must be noticed,
not silently read as empty.

**Depends on:** B07, B20 · **Size:** M · **Status:** Done 2026-12-03 · **Deploy
note:** additive - 041 adds empty columns the old code never reads. After the deploy,
the worker's first cycle fills antibiotics' main group from the server's `EZT_GROUP`;
until then health's `groups` check is degraded. Nothing is created on the client's
account: the in-app group is made by the switch-over (B25).

## Build

- **Migration 041:** on `buckets`, `ezt_group_id`, `ezt_group_name`,
  `ezt_in_app_group_id`, `ezt_in_app_group_name` - nullable until set, the ids unique.
- `backend/src/db/buckets.ts`:
  - `fillGroupsFromEnv()` - at the worker's start, for the antibiotics bucket only and
    only while its main group is empty: the name from `EZT_GROUP`, the id from
    `listGroups()` by exact name; recorded as `bucket.group_set`. A missing group logs
    an error and leaves it empty - intake for that bucket waits;
  - `ensureInAppGroup(bucket)` - the "<main group> - In app" group by exact name, or
    created through `createGroup`, once; recorded as `bucket.in_app_group_created`.
    Called only by the switch-over (B25), so nothing is created on the client's
    account before its OK;
  - `setGroup(bucketId, name, by)` and the command `npm run bucket -- group <key>
    "<group name>"` - for any bucket, on each environment, since dev and production
    use different groups and a migration cannot know them: the id looked up by exact
    name; refused when the group is not found; recorded as `bucket.group_set`. This
    creates the `npm run bucket` command (`backend/src/cli/bucket.ts`), which B26 and
    B34 extend - whichever is built first creates it;
  - `checkGroupNames()` - at the start of each cycle, one `listGroups()`: a group
    whose id now carries a new name gets the new name, recorded as
    `bucket.group_renamed`; a group whose id is gone marks that bucket's intake
    stopped.
- `backend/src/db/health.ts`: per bucket, "group found" - degraded when a group is
  missing.
- `core/activity.ts`: the three actions, each with its `detail` documented.

## Done when

- [x] `scripts/bucket-groups-live-check.ts`: the group filled from the environment
      once, and not again; a rename followed and recorded; a missing group shows in
      health; the unique constraints.
- [x] Unit tests for the functions with the client mocked: the name matched exactly
      (not `like`); `createGroup` called only when the in-app group is missing; the
      command's arguments and its refusal for an unknown group.
- [x] `scripts/activity-live-check.ts`: the actions recorded.

## Tests

The live checks and unit tests; and once on the test account (As built).

## Docs to update in the same commit

`docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/AUDIT.md`, `docs/LOGGING.md`,
`docs/POLLER.md` (where the group comes from), `docs/BUCKETS.md`.

## Not in this ticket

Reading by membership (B24); the switch-over (B25); retiring `EZT_GROUP` (B25).

## As built

- **The name, with Jeel (2026-12-03):** the second group is "<main group> - In
  app" - "Antibiotics - In app", 20 characters - in place of "<Bucket> - Added to
  app", which EZ Texting refuses (B20: "Antibiotics - Added to app" is 26 of its 25). So
  a main group is 16 characters at most: the command refuses a longer one, as does the
  fill from `EZT_GROUP`. The ticket's "taken" names became "in app" throughout -
  `ezt_in_app_group_*`, `ensureInAppGroup`, `bucket.in_app_group_created` - and "-
  taken" became "- In app" in every doc and code comment, but migration 028's, which
  has run.
- **Where it lives:** `db/bucket-groups.ts`, not `db/buckets.ts` - about 380 lines
  of its own; the rules, pure, in `core/bucket-groups.ts`, beside the 25-character
  limit, which the EZ Texting client now takes from there. The functions as built:
  `checkBucketGroups` (the ticket's `fillGroupsFromEnv` and `checkGroupNames`, one
  look), `setMainGroup` (`setGroup`), `ensureInAppGroup`. EZ Texting is passed in, so
  the live checks stand in for it.
- **The fill from `EZT_GROUP` runs every cycle, not once at the start**, while
  antibiotics' main group is empty - so EZ Texting down as the worker starts does not
  leave it empty until a restart. Folded into the cycle's look at the groups: one
  `listGroups` a cycle serves both, and none at all when no bucket holds a group and
  none is to be filled. Once filled, `EZT_GROUP` is never read for it again. Not
  filled - no group of exactly that name, a name over 16, a group another bucket
  holds - is logged once (`bucket.group_not_filled`), again only when the reason
  changes.
- **"Intake stopped" is a column per group, `*_missing_since`**, not a cleared id: a
  gone group keeps its id and name, so a listing that missed it once is undone the
  next cycle (`bucket.group_found`). Health is degraded while it is set, and B24's read
  will skip the bucket. So five actions, not three: `bucket.group_set`,
  `bucket.in_app_group_created`, `bucket.group_renamed`, `bucket.group_missing`,
  `bucket.group_found`.
- **The names are not unique**, unlike the ticket's "each unique": the ids are. EZ
  Texting keeps its names unique itself, and a gone group keeps its name here - one a
  new group may then take. A unique name would have failed every look from then on.
  One group being two buckets' - or a bucket's main and in-app group both - is refused
  by the code with every bucket row locked (`heldElsewhere`), and by
  `buckets_ezt_groups_differ` within a row.
- **The in-app group** is held, found by exact name (`bucket.group_set`, `via:
  'found'`) or created with a note: "The app moves people here from "<main group>"
  once it has them. Please do not delete." EZ Texting is asked before the rows are
  locked. A gone one is replaced, the record keeping the old. Nothing calls it yet:
  B25 first, then B24 before its first move.
- **Health's `groups` check** reads the bucket rows, never EZ Texting: degraded for a
  bucket with no main group, or a group of its gone. An in-app group not made yet is
  no fault. Admin > Overview names it "EZ Texting groups".
- **Built beyond the ticket:** the command lists a near name when the case differs
  ("there is "weightloss""); a look that fails - EZ Texting or the database - writes
  nothing, all of it in one transaction; the worker logs ids, never a group's name.
- **The run on the test account, 2026-12-03** - the functions with the real client on
  a scratch database, 11 checks, all passed: antibiotics filled from `EZT_GROUP`
  (`weightloss`, only read) by its id; the command setting a `zzb21-...` group made for
  the run, and refusing a name not on the account; `ensureInAppGroup` creating
  "zzb21-... - In app" with its note, read back as given (84 characters), then held
  with no request; the in-app group deleted on the account - marked missing, health
  naming it. Both groups deleted and checked gone. Twelve of the minute's 200 requests.
  Not tried there: a rename - EZ Texting's rename endpoint is not known, so renames are
  proved with the stand-in only.
- **Counts:** backend unit tests 2123 to 2151 (`core/bucket-groups.test.ts` 13,
  `db/bucket-groups.test.ts` 10, `worker/groups.test.ts` 4, the command's arguments
  1); frontend 537 to 538; `bucket-groups-live-check` new, 63; `activity-live-check`
  79 to 84; `health-live-check` 32 to 35 - it had to set antibiotics' group for its
  report to be ok.
- **Left as found:** `BUCKETS.md` is about 640 lines, past `DOCS.md` rule 7's 600 - a
  split by topic is left for later, as `AUTO-CALLS.md`'s. Admin > Leads' Bucket column
  test (`LeadsPage.test.tsx`, B29) failed once in a full frontend run - the headers
  read before the buckets arrived - and passed alone and in three full runs after.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
