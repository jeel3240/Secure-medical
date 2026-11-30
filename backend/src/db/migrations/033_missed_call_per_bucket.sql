-- The missed-call text and line per bucket - B33, 2026-11-30.
-- docs/INCOMING-CALLS.md, "A missed call"; docs/SCHEMA.md, `buckets`;
-- docs/BUCKETS.md.
--
-- A lead whose call to us nobody answered hears a line and is texted, both naming
-- the brand: the text was one `settings` row, `message_missed_call`, the line a
-- constant in the code. With several buckets a weight-loss lead would hear and
-- read antibiotics' brand. From here each bucket has its own, and the code reads
-- the lead's bucket's - its newest conversation's (`db/lead-texts.ts`,
-- `db/calls.ts`).
--
-- `missed_call_text`: the text, antibiotics' copied from `message_missed_call`.
-- `missed_call_speech`: the line, antibiotics' with the code's words exactly. Both
-- required: a bucket is made with its own, by the migration that adds it.
--
-- It stops, changing nothing, if a bucket other than antibiotics exists - it would
-- be left with no words, and none of antibiotics' is its own - or if the copy is
-- not the settings row's.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and it reads `message_missed_call`, so the row stays: nothing reads it once the
-- new code runs, and B13, a deploy later, deletes it - after checking it still
-- equals antibiotics' copy (docs/BUCKETS.md, "The database").

ALTER TABLE buckets
  ADD COLUMN missed_call_text TEXT,
  ADD COLUMN missed_call_speech TEXT;

UPDATE buckets
SET missed_call_text = (SELECT value FROM settings WHERE key = 'message_missed_call'),
    missed_call_speech = 'Thank you for calling eDrugstore. Our team member is not available right now, and will call you back shortly. Goodbye.'
WHERE key = 'antibiotics';

DO $$
DECLARE
  others integer;
  copied text;
  setting text;
BEGIN
  SELECT count(*) INTO others FROM buckets WHERE key <> 'antibiotics';
  IF others > 0 THEN
    RAISE EXCEPTION 'buckets: % bucket(s) besides antibiotics, with no missed-call words of their own - give them theirs first', others;
  END IF;
  SELECT missed_call_text INTO copied FROM buckets WHERE key = 'antibiotics';
  SELECT value INTO setting FROM settings WHERE key = 'message_missed_call';
  IF copied IS NULL OR copied IS DISTINCT FROM setting THEN
    RAISE EXCEPTION 'buckets: antibiotics'' missed-call text is not settings.message_missed_call - nothing copied';
  END IF;
END $$;

ALTER TABLE buckets
  ALTER COLUMN missed_call_text SET NOT NULL,
  ALTER COLUMN missed_call_speech SET NOT NULL;
