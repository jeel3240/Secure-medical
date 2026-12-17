-- List calls switched on - C29, 2026-12-17. docs/CALL-LISTS.md, "When list calls
-- go"; docs/DEPLOY.md, "Phase 9's deploy".
--
-- `call_lists_on` (047) kept list calls off on every server until Phase 9 was
-- deployed whole: no list could start, the dialler placed no list call. This is
-- that deploy, so the switch turns on by itself as its migrations run - no
-- command on the server. Nothing is called by it alone: a list is called only
-- once someone uploads it and presses Start.
--
-- The change is recorded with the value it replaced, as it was written
-- (`list_calls.switched`, no person as the actor), in this file's transaction. A server already on - switched by
-- hand - is left as it is, and nothing is recorded for it.
--
-- To switch list calls off again: a new migration setting it to 'false' the same
-- way, recorded the same way (DEPLOY.md). The code before this deploy reads no
-- list setting, so it runs on unchanged while this applies.

WITH switched AS (
  UPDATE settings s
  SET value = 'true', updated_at = now()
  FROM (
    SELECT key, value
    FROM settings
    WHERE key = 'call_lists_on' AND value <> 'true'
    FOR UPDATE
  ) was
  WHERE s.key = was.key
  RETURNING was.value AS from_value
)
INSERT INTO activity_log (action, actor_id, detail)
SELECT 'list_calls.switched', NULL,
       jsonb_build_object('from', from_value, 'to', 'true', 'via', 'migration')
FROM switched;
