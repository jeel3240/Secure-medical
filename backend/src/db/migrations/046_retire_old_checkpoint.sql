-- The old poller's checkpoint retired - B55, 2026-12-12. docs/POLLER.md, "The
-- switch-over"; docs/SCHEMA.md, "`settings` rows".
--
-- Two `settings` rows the date-based poller kept: `ezt_poll_checkpoint`, the
-- newest contact's `createdAt` it had taken in, and `poll_overlap_minutes`, how far
-- behind it it read again. The two-group read (B24) reads neither; the checkpoint
-- was read only by the switch-over (B25), once, on production, which kept its
-- value in its `bucket.switched_over` record. The switch-over's code goes in the
-- same change, so nothing reads either row: they go.
--
-- **It stops, changing nothing,** while any bucket's switch-over is unfinished - a
-- bucket with no `switched_over_at` - or while the checkpoint row holds a value no
-- `bucket.switched_over` record keeps: the row would be its only record (018's
-- pattern; docs/AUDIT.md). On a database whose poller never read the old way there
-- is no checkpoint row, and nothing to check but the buckets.
--
-- The code before it, still running while this migrates (B02's order), reads the
-- checkpoint only in a switch-over, which is finished, and falls back from
-- `ezt_last_read_at` to the checkpoint's time only where that row is missing,
-- which a poller since B06 always writes.

DO $$
DECLARE
  n integer;
  ids text;
  kept text;
BEGIN
  SELECT count(*), string_agg(key, ', ' ORDER BY id) INTO n, ids FROM buckets WHERE switched_over_at IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'buckets: % bucket(s) whose switch-over is not finished: % - the checkpoint is still read', n, ids;
  END IF;

  SELECT value INTO kept FROM settings WHERE key = 'ezt_poll_checkpoint';
  IF FOUND AND NOT EXISTS (
    SELECT 1 FROM activity_log
    WHERE action = 'bucket.switched_over' AND detail->>'checkpoint' IS NOT DISTINCT FROM kept
  ) THEN
    RAISE EXCEPTION 'settings: no bucket.switched_over record keeps the checkpoint %, which would be lost', kept;
  END IF;
END $$;

DELETE FROM settings WHERE key IN ('ezt_poll_checkpoint', 'poll_overlap_minutes');
