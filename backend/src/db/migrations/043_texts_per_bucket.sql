-- Texts switched per bucket - B26, 2026-12-03. docs/BUCKETS.md, "Switching a
-- bucket on"; docs/POLLER.md, "A cycle"; docs/SCHEMA.md, `buckets`.
--
-- A new bucket starts with everything off (BUCKETS.md, "What each bucket has"):
-- its calls (034) and Seri (039) had switches; its texts had none, so the poller
-- took in and texted a bucket's people as soon as its group was set. With this
-- switch off, the poller leaves the bucket's group alone - people wait in it -
-- and the first-question retry and the resend leave its conversations alone.
-- Switched on (`npm run bucket -- texts <key> on`), the next read takes in and
-- texts everyone waiting, however long ago they arrived (Jeel, 2026-11-27).
--
-- `texts_on`: the switch. Antibiotics' on - its texts go out today - every other
-- bucket's off until someone switches it on, each change in `activity_log`
-- (`bucket.switched`, `which: 'texts'`).
--
-- Additive: the code from before this migration reads no such column, so it runs
-- on while this deploys (docs/DEPLOY.md, "Deploying").

ALTER TABLE buckets ADD COLUMN texts_on BOOLEAN NOT NULL DEFAULT false;

UPDATE buckets SET texts_on = true WHERE key = 'antibiotics';

COMMENT ON COLUMN buckets.texts_on IS
  'Its texts switch (B26): off, the poller leaves its group alone and the opener retry and resend its conversations. Antibiotics on; every other bucket off until switched on.';
