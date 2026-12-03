-- The switch-over - B25, 2026-12-03. docs/BUCKETS.md, "Finding people: two groups
-- per bucket"; docs/POLLER.md, "The switch-over"; docs/SCHEMA.md, `buckets`.
--
-- Antibiotics' main group holds every lead the old poller took in, and older
-- contacts it never took in: the old poller found people by `createdAt`, newer
-- than its checkpoint, and never took anyone out of the group. The two-group read
-- (B24) takes in everyone in a main group, so on its first read it would text
-- all of them. The switch-over runs first, once: everyone in the group from
-- before is moved to the in-app group without a text, and only a contact newer
-- than the old checkpoint is taken in as usual (`worker/poller.ts`, `switchOverBucket`).
--
-- `switched_over_at`: when the bucket's switch-over finished - empty while it is
-- to run or running. A bucket made from now on is read the new way from the
-- start, so the column's default fills it in. Every bucket already here is filled
-- too, but antibiotics when it has a past to switch over from: a lead taken in,
-- or the old poller's checkpoint. A database that has neither - a scratch one, a
-- new server - never read a group the old way, so nothing in its group is from
-- before: its people are taken in as on any read.
--
-- Additive: the code from before this migration reads no such column, so it runs
-- on while this deploys (docs/DEPLOY.md, "Deploying"). The checkpoint stays: the
-- switch-over reads it until it is done, then keeps its value in the activity log
-- (`bucket.switched_over`); the row is deleted in a later deploy (B55).

ALTER TABLE buckets ADD COLUMN switched_over_at TIMESTAMPTZ DEFAULT now();

UPDATE buckets SET switched_over_at = NULL
WHERE key = 'antibiotics'
  AND (EXISTS (SELECT 1 FROM leads) OR EXISTS (SELECT 1 FROM settings WHERE key = 'ezt_poll_checkpoint'));

COMMENT ON COLUMN buckets.switched_over_at IS
  'When the bucket''s switch-over finished (B25): everyone in its main group from before the two-group read moved without a text. Empty while it is to run.';
