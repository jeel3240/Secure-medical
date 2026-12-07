-- A bucket's two EZ Texting groups - B21, 2026-12-03. docs/BUCKETS.md, "Finding
-- people: two groups per bucket"; docs/SCHEMA.md, `buckets`.
--
-- The partner adds a bucket's leads to its main group; the app moves each person
-- it has taken in to the bucket's second group, "<main group> - In app" (Jeel,
-- 2026-12-03), so the main group holds only people not yet taken in (B24). Each is
-- kept by id and name: the poller reads by name - EZ Texting ignores a group id
-- filter - and the id tells a renamed group, followed, from a deleted one.
--
-- Nothing is filled in here: a migration cannot read `.env`, and dev and
-- production read different groups. The worker fills antibiotics' main group from
-- `EZT_GROUP`, by itself, once (`db/bucket-groups.ts`); `npm run bucket -- group`
-- sets any bucket's; the in-app group is found or created by the switch-over (B25).
--
-- `*_missing_since`: when the worker's check last found that group's id gone from
-- the account - null while it is there.
--
-- The ids are unique, so no two buckets read one group, nor fill one; the names
-- are not. EZ Texting keeps its own names unique, and a gone group keeps here the
-- name it had - which a new group on the account may then take, and a bucket
-- then hold. The check follows every rename in one transaction, so two groups
-- that swapped names are followed together.
--
-- Additive: the code from before this migration reads none of these columns, so
-- it runs on while this deploys (docs/DEPLOY.md, "Deploying").

ALTER TABLE buckets
  ADD COLUMN ezt_group_id TEXT,
  ADD COLUMN ezt_group_name TEXT,
  ADD COLUMN ezt_group_missing_since TIMESTAMPTZ,
  ADD COLUMN ezt_in_app_group_id TEXT,
  ADD COLUMN ezt_in_app_group_name TEXT,
  ADD COLUMN ezt_in_app_group_missing_since TIMESTAMPTZ,
  -- No two buckets read one group, nor fill one. One bucket's main group being
  -- another's in-app group is refused by the code, the rows locked
  -- (`heldElsewhere`, core/bucket-groups.ts).
  ADD CONSTRAINT buckets_ezt_group_id_unique UNIQUE (ezt_group_id),
  ADD CONSTRAINT buckets_ezt_in_app_group_id_unique UNIQUE (ezt_in_app_group_id),
  -- A group's id and name come together.
  ADD CONSTRAINT buckets_ezt_group_whole CHECK ((ezt_group_id IS NULL) = (ezt_group_name IS NULL)),
  ADD CONSTRAINT buckets_ezt_in_app_group_whole CHECK ((ezt_in_app_group_id IS NULL) = (ezt_in_app_group_name IS NULL)),
  -- Only a group the bucket holds can be missing.
  ADD CONSTRAINT buckets_ezt_group_missing_held CHECK (ezt_group_missing_since IS NULL OR ezt_group_id IS NOT NULL),
  ADD CONSTRAINT buckets_ezt_in_app_group_missing_held CHECK (ezt_in_app_group_missing_since IS NULL OR ezt_in_app_group_id IS NOT NULL),
  -- A bucket's two groups are two: the app moves people out of one into the other.
  ADD CONSTRAINT buckets_ezt_groups_differ CHECK (ezt_group_id <> ezt_in_app_group_id),
  -- EZ Texting's own limit, 25 characters (EZTEXTING-API.md, "Groups"). A main
  -- group is set only with 16 at most, so its in-app group's name fits with
  -- " - In app" after it - the code's rule, not this table's: a main group
  -- renamed longer on the account later is still followed.
  ADD CONSTRAINT buckets_ezt_group_name_length CHECK (char_length(ezt_group_name) BETWEEN 1 AND 25),
  ADD CONSTRAINT buckets_ezt_in_app_group_name_length CHECK (char_length(ezt_in_app_group_name) BETWEEN 1 AND 25);
