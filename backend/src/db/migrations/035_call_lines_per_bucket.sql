-- The call lines per bucket - B50, 2026-11-30. docs/AUTO-CALL-SCRIPT.md, "The
-- script"; docs/SCHEMA.md, `buckets`; docs/BUCKETS.md.
--
-- What a robot call says outside its questions that is its bucket's own - the
-- stop words and stop line, the voicemail, the link text - were columns of its
-- script (`call_scripts`, 015), which Seri borrowed. New buckets have no robot
-- script (Jeel, 2026-11-27), so theirs would have nowhere to live. From here they
-- are the bucket's, read through the call's conversation (`loadCallLines`,
-- db/call-script.ts) by the script and by Seri alike.
--
-- Antibiotics' copied word for word from its active script. All four required: a
-- bucket is made with its own, by the migration that adds it. It stops, changing
-- nothing, if a bucket has no active script to copy them from - it would be left
-- with none.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and reads the four on `call_scripts` on every robot webhook, so they stay there:
-- nothing reads them once the new code runs, and B13, a deploy later, drops them -
-- after checking they still equal the bucket's (docs/BUCKETS.md, "The database").

ALTER TABLE buckets
  ADD COLUMN opt_out_words TEXT[],
  ADD COLUMN opt_out_body TEXT,
  ADD COLUMN voicemail_body TEXT,
  ADD COLUMN link_text TEXT;

UPDATE buckets b
SET opt_out_words = s.opt_out_words,
    opt_out_body = s.opt_out_body,
    voicemail_body = s.voicemail_body,
    link_text = s.link_text
FROM call_scripts s
WHERE s.bucket_id = b.id AND s.is_active;

DO $$
DECLARE
  bare integer;
BEGIN
  SELECT count(*) INTO bare FROM buckets
  WHERE opt_out_words IS NULL OR opt_out_body IS NULL OR voicemail_body IS NULL OR link_text IS NULL;
  IF bare > 0 THEN
    RAISE EXCEPTION 'buckets: % bucket(s) with no active call script to copy the call lines from - give them theirs first', bare;
  END IF;
END $$;

ALTER TABLE buckets
  ALTER COLUMN opt_out_words SET NOT NULL,
  ALTER COLUMN opt_out_body SET NOT NULL,
  ALTER COLUMN voicemail_body SET NOT NULL,
  ALTER COLUMN link_text SET NOT NULL;
