-- One switch for a bucket's calls - B58, 2026-12-06. docs/AUTO-CALLS.md, "A
-- bucket's switch"; docs/AI-AGENT.md, section 7; docs/SCHEMA.md, `buckets`.
--
-- Every robot call is Seri's since B54 (migration 040), so a bucket was called
-- only with both its calls switch (`calls_on`, B34) and Seri's switch for it
-- (`ai_agent_on`, B35, migration 039) on: two switches for one thing (Jeel,
-- 2026-12-06). `calls_on` is the one switch from now: on, she calls the bucket's
-- leads; off, nobody does.
--
-- Joined so that nothing off is switched on: a bucket keeps its calls on only if
-- both were on. `calls_since` is left as it was, as switching calls off leaves it.
--
-- Each bucket's two switches as they were, and its calls as they are now, go in
-- the activity log first - `bucket.switches_joined`, the system's doing, one row
-- a bucket - since the column goes, and with it the only record of Seri's switch
-- for a bucket (docs/AUDIT.md).
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying").
-- It reads Seri's switch from `settings.ai_agent`, never `ai_agent_on`, which 039
-- added in this same deploy - so the column can go now, and the settings row
-- stays for the old code until B13 deletes it.
--
-- Nothing else changes: the texts switches, the knowledge packs, AUTO_CALLS and
-- `settings.auto_calls_on`, past `ai_agent.switched` rows.

INSERT INTO activity_log (action, actor_id, detail)
SELECT 'bucket.switches_joined', NULL,
       jsonb_build_object('bucketId', id, 'callsOn', calls_on, 'seriOn', ai_agent_on, 'callsOnNow', calls_on AND ai_agent_on)
FROM buckets
ORDER BY id;

UPDATE buckets SET calls_on = false WHERE calls_on AND NOT ai_agent_on;

ALTER TABLE buckets DROP COLUMN ai_agent_on;
