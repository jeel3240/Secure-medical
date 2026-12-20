-- The voice a bucket's calls say their own lines in: Google's Chirp3-HD "Leda",
-- US English, in place of "Kore" - chosen by ear on a real phone in C28's walk,
-- from six of Twilio's voices, Kore's among them, which sounded machine-made
-- (Jeel, 2026-12-16). It says every fixed line of a bucket's calls: a list
-- call's lines (CALL-LISTS.md, "The lines"), and the voicemail, hold and busy
-- lines around Seri's calls. Seri's own voice is ElevenLabs's, set in the relay
-- (AI-RELAY.md), and does not change.
--
-- Every bucket still on Kore moves - each bucket's calls share antibiotics'
-- voice (ADD-A-BUCKET.md) - and each move is recorded with the voice it
-- replaced (`bucket.voice_changed`), in this file's transaction. A bucket set to
-- another voice since is left as it is, and nothing is recorded for it.

WITH moved AS (
  UPDATE buckets b
  SET voice = 'Google.en-US-Chirp3-HD-Leda'
  FROM (
    SELECT id, voice
    FROM buckets
    WHERE voice = 'Google.en-US-Chirp3-HD-Kore'
    FOR UPDATE
  ) was
  WHERE b.id = was.id
  RETURNING b.id, was.voice AS from_voice
)
INSERT INTO activity_log (action, actor_id, detail)
SELECT 'bucket.voice_changed', NULL,
       jsonb_build_object('bucketId', id, 'from', from_voice, 'to', 'Google.en-US-Chirp3-HD-Leda', 'via', 'migration')
FROM moved
ORDER BY id;
