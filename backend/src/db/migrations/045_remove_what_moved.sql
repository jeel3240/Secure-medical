-- Remove what moved - B13, 2026-12-12. docs/BUCKETS.md, "The database";
-- docs/SCHEMA.md.
--
-- Phase 8 copied facts to their new homes and left the old copies for the code
-- still running while each deploy migrated (docs/DEPLOY.md, "Deploying"). The code
-- production runs since the Phase 8 deploy reads none of them, so they go: each
-- fact stored once.
--
-- - On `leads`: `source` and `ezt_added_at`, now each arrival's (028, B09);
--   `group_id` and `group_name`, the main group of the arrival's bucket (041, B21);
--   `previous_lead_id`, never used. The index `idx_leads_received` (013), replaced
--   by 029's.
-- - On `flows`: `ezt_group`, never used - a bucket holds its groups (041).
-- - The trigger `calls_conversation_bridge` (030), which gave a robot call written
--   by the code before 030 its conversation; the code since names one.
-- - The settings rows `message_missed_call` (now each bucket's, 033) and `ai_agent`
--   (now each bucket's calls switch, 039 and 044).
-- - On `call_scripts`: the nine lines copied to each bucket by 035 and 036.
--
-- And `calls.ai_knowledge_key`, optional while 037 deployed, is required on every
-- call Seri took.
--
-- **Nothing is lost.** Before anything changes it fills in what was missing and
-- checks that every old copy equals its new home; it stops, naming what it found
-- and changing nothing, where one differs. One exception is said and deliberate:
-- `ai_agent` is deleted unchecked - 039 copied it, and every switch since is a
-- `bucket.switched` or `ai_agent.switched` row in the activity log.
--
-- **While it runs, the code before it is still running** (B02's order: migrate,
-- then `up`), and its intake writes the four lead columns: a contact arriving in
-- that minute fails to be taken in, stays in its bucket's main group, and is taken
-- in by the new worker's first read. Nothing is lost; the log shows it
-- (`DEPLOY.md`, "The deploy after Phase 8's"). There is no way back after this one.

-- A lead the old poller took in while 028 deployed has a conversation and no
-- arrival: give it one by 028's rule, so its source and createdAt are kept.
INSERT INTO bucket_arrivals (lead_id, bucket_id, arrived_at, ezt_added_at, source, result, conversation_id)
SELECT l.id, first.bucket_id, COALESCE(l.ezt_added_at, l.created_at), l.ezt_added_at, l.source,
       CASE WHEN first.status = 'suppressed' THEN 'blocked' ELSE 'started' END,
       first.id
FROM leads l
JOIN LATERAL (
  SELECT c.id, c.status, f.bucket_id FROM conversations c
  JOIN flows f ON f.id = c.flow_id
  WHERE c.lead_id = l.id
  ORDER BY c.created_at, c.id
  LIMIT 1
) first ON true
WHERE NOT EXISTS (SELECT 1 FROM bucket_arrivals a WHERE a.lead_id = l.id)
ORDER BY l.id;

DO $$
DECLARE
  n integer;
  ids text;
BEGIN
  -- Every lead's source and createdAt are its first arrival's.
  SELECT count(*), string_agg(l.id::text, ', ' ORDER BY l.id) INTO n, ids
  FROM leads l
  JOIN LATERAL (
    SELECT a.ezt_added_at, a.source FROM bucket_arrivals a
    WHERE a.lead_id = l.id ORDER BY a.arrived_at, a.id LIMIT 1
  ) first ON true
  WHERE first.ezt_added_at IS DISTINCT FROM l.ezt_added_at OR first.source IS DISTINCT FROM l.source;
  IF n > 0 THEN
    RAISE EXCEPTION 'leads: % lead(s) whose source or createdAt is not their first arrival''s - they would be lost: %', n, ids;
  END IF;

  -- A lead with no arrival - none with a conversation is left - holds nothing to lose.
  SELECT count(*), string_agg(l.id::text, ', ' ORDER BY l.id) INTO n, ids
  FROM leads l
  WHERE NOT EXISTS (SELECT 1 FROM bucket_arrivals a WHERE a.lead_id = l.id)
    AND (l.source IS NOT NULL OR l.ezt_added_at IS NOT NULL OR l.group_id IS NOT NULL OR l.group_name IS NOT NULL);
  IF n > 0 THEN
    RAISE EXCEPTION 'leads: % lead(s) with no arrival hold a source, createdAt or group - they would be lost: %', n, ids;
  END IF;

  SELECT count(*), string_agg(id::text, ', ' ORDER BY id) INTO n, ids FROM leads WHERE previous_lead_id IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'leads: % lead(s) name a previous lead - it would be lost: %', n, ids;
  END IF;

  -- A lead's group is the main group of its first arrival's bucket: by id where it
  -- has one - a group renamed keeps its id - else by name.
  SELECT count(*), string_agg(l.id::text, ', ' ORDER BY l.id) INTO n, ids
  FROM leads l
  JOIN LATERAL (
    SELECT b.ezt_group_id, b.ezt_group_name FROM bucket_arrivals a JOIN buckets b ON b.id = a.bucket_id
    WHERE a.lead_id = l.id ORDER BY a.arrived_at, a.id LIMIT 1
  ) first ON true
  WHERE (l.group_id IS NOT NULL AND l.group_id IS DISTINCT FROM first.ezt_group_id)
     OR (l.group_id IS NULL AND l.group_name IS NOT NULL AND l.group_name IS DISTINCT FROM first.ezt_group_name);
  IF n > 0 THEN
    RAISE EXCEPTION 'leads: % lead(s) whose group is not their bucket''s main group - it would be lost: %', n, ids;
  END IF;

  SELECT count(*), string_agg(key, ', ' ORDER BY key) INTO n, ids FROM flows WHERE ezt_group IS NOT NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'flows: % flow(s) name a group - it would be lost: %', n, ids;
  END IF;

  -- The bridge goes: every robot call must already name its conversation.
  SELECT count(*) INTO n FROM calls WHERE direction = 'automated' AND conversation_id IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'calls: % automated call(s) with no conversation', n;
  END IF;

  -- The missed-call text: the settings row must still be antibiotics' words.
  SELECT count(*) INTO n FROM settings s
  WHERE s.key = 'message_missed_call'
    AND s.value IS DISTINCT FROM (SELECT b.missed_call_text FROM buckets b WHERE b.key = 'antibiotics');
  IF n > 0 THEN
    RAISE EXCEPTION 'settings: message_missed_call is not antibiotics'' missed-call text - its words would be lost';
  END IF;

  -- Every script's nine lines - active or not - must still be its bucket's.
  SELECT count(*), string_agg(s.key, ', ' ORDER BY s.id) INTO n, ids
  FROM call_scripts s JOIN buckets b ON b.id = s.bucket_id
  WHERE s.opt_out_words IS DISTINCT FROM b.opt_out_words
     OR s.opt_out_body IS DISTINCT FROM b.opt_out_body
     OR s.voicemail_body IS DISTINCT FROM b.voicemail_body
     OR s.link_text IS DISTINCT FROM b.link_text
     OR s.voice IS DISTINCT FROM b.voice
     OR s.hold_body IS DISTINCT FROM b.hold_body
     OR s.hold_next_body IS DISTINCT FROM b.hold_next_body
     OR s.hold_place_body IS DISTINCT FROM b.hold_place_body
     OR s.busy_body IS DISTINCT FROM b.busy_body;
  IF n > 0 THEN
    RAISE EXCEPTION 'call_scripts: % script(s) whose lines are not their bucket''s - they would be lost: %', n, ids;
  END IF;
  SELECT count(*) INTO n FROM call_scripts WHERE bucket_id IS NULL;
  IF n > 0 THEN
    RAISE EXCEPTION 'call_scripts: % script(s) in no bucket - their lines would be lost', n;
  END IF;
END $$;

-- Seri's calls: the pack is required on every call she took. One she took while
-- 037 deployed - the code before it - has none: antibiotics', the one pack it knew.
UPDATE calls SET ai_knowledge_key = 'antibiotics' WHERE ai_started_at IS NOT NULL AND ai_knowledge_key IS NULL;
ALTER TABLE calls
  DROP CONSTRAINT calls_ai_key_only_when_started,
  ADD CONSTRAINT calls_ai_started_with_key CHECK ((ai_started_at IS NULL) = (ai_knowledge_key IS NULL));

DROP TRIGGER calls_conversation_bridge ON calls;
DROP FUNCTION calls_conversation_bridge();

DELETE FROM settings WHERE key IN ('message_missed_call', 'ai_agent');

ALTER TABLE call_scripts
  DROP COLUMN opt_out_words,
  DROP COLUMN opt_out_body,
  DROP COLUMN voicemail_body,
  DROP COLUMN link_text,
  DROP COLUMN voice,
  DROP COLUMN hold_body,
  DROP COLUMN hold_next_body,
  DROP COLUMN hold_place_body,
  DROP COLUMN busy_body;

DROP INDEX idx_leads_received;

ALTER TABLE leads
  DROP COLUMN source,
  DROP COLUMN group_id,
  DROP COLUMN group_name,
  DROP COLUMN ezt_added_at,
  DROP COLUMN previous_lead_id;

ALTER TABLE flows DROP COLUMN ezt_group;
