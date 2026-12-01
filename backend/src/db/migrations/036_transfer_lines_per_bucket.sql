-- The transfer's lines and the voice per bucket - B53, 2026-11-30.
-- docs/AUTO-CALL-TRANSFER.md, "The hold line"; docs/SCHEMA.md, `buckets`;
-- docs/BUCKETS.md.
--
-- New buckets have no robot script: their calls are Seri's (Jeel, 2026-11-27).
-- 035 moved the stop words and line, the voicemail and the link text onto the
-- bucket (B50). What else a call of hers says came from the script too: on a
-- "yes", the hold line, the lead's place in line - "You are next.", "You are
-- number {place} in line." - and the busy line; and the voice every line is said
-- in. From here they are the bucket's, read through the call's conversation
-- (`loadCallLines`, db/call-script.ts), so a bucket with no script can be called
-- by Seri alone. The script keeps its questions, their replies and the
-- no-response line.
--
-- Antibiotics' copied word for word from its active script. All five required, the
-- place line saying where the place goes, as on the script (019). It stops,
-- changing nothing, if a bucket has no active script to copy them from - it would be
-- left with none.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and reads the five on `call_scripts`, so they stay there: nothing reads them once
-- the new code runs, and B13, a deploy later, drops them - after checking they still
-- equal the bucket's (docs/BUCKETS.md, "The database").

ALTER TABLE buckets
  ADD COLUMN voice TEXT,
  ADD COLUMN hold_body TEXT,
  ADD COLUMN hold_next_body TEXT,
  ADD COLUMN hold_place_body TEXT,
  ADD COLUMN busy_body TEXT;

UPDATE buckets b
SET voice = s.voice,
    hold_body = s.hold_body,
    hold_next_body = s.hold_next_body,
    hold_place_body = s.hold_place_body,
    busy_body = s.busy_body
FROM call_scripts s
WHERE s.bucket_id = b.id AND s.is_active;

DO $$
DECLARE
  bare integer;
BEGIN
  SELECT count(*) INTO bare FROM buckets
  WHERE voice IS NULL OR hold_body IS NULL OR hold_next_body IS NULL OR hold_place_body IS NULL OR busy_body IS NULL;
  IF bare > 0 THEN
    RAISE EXCEPTION 'buckets: % bucket(s) with no active call script to copy the transfer lines from - give them theirs first', bare;
  END IF;
END $$;

ALTER TABLE buckets
  ALTER COLUMN voice SET NOT NULL,
  ALTER COLUMN hold_body SET NOT NULL,
  ALTER COLUMN hold_next_body SET NOT NULL,
  ALTER COLUMN hold_place_body SET NOT NULL,
  ALTER COLUMN busy_body SET NOT NULL,
  ADD CONSTRAINT buckets_hold_place_says_place CHECK (hold_place_body LIKE '%{place}%');
