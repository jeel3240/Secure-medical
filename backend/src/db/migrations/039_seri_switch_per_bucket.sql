-- Seri's switch per bucket - B35, 2026-12-02. docs/AI-AGENT.md, section 7;
-- docs/SCHEMA.md, `buckets`; docs/BUCKETS.md, "Seri with several buckets".
--
-- Seri's switch was one `settings` row, `ai_agent`: on, every robot call went to
-- her. With several buckets each has its own - a new bucket's Seri is switched on
-- only once her answers for it have passed testing - and a call goes to her only
-- when its own bucket's switch is on (`ai/answer.ts`, `db/auto-dial.ts`,
-- `db/auto-calls.ts`).
--
-- `ai_agent_on`: off for every bucket but antibiotics, which takes the settings
-- row's - on only when it says exactly `on`, as the code read it until now
-- (`parseAiAgentSwitch`); missing, or anything else, is off.
--
-- It stops, changing nothing, if there is no antibiotics bucket, or its copy is not
-- the row's.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and it reads and writes `settings.ai_agent`, so the row stays: nothing reads it
-- once the new code runs, and B13, a deploy later, deletes it. A switch made
-- through the old code between this migration and `up` is not carried over, so
-- Seri is not switched during the deploy.

ALTER TABLE buckets ADD COLUMN ai_agent_on BOOLEAN NOT NULL DEFAULT false;

UPDATE buckets SET ai_agent_on = true
WHERE key = 'antibiotics' AND EXISTS (SELECT 1 FROM settings WHERE key = 'ai_agent' AND value = 'on');

DO $$
DECLARE
  copied boolean;
  setting boolean;
BEGIN
  SELECT ai_agent_on INTO copied FROM buckets WHERE key = 'antibiotics';
  setting := EXISTS (SELECT 1 FROM settings WHERE key = 'ai_agent' AND value = 'on');
  IF copied IS NULL THEN
    RAISE EXCEPTION 'buckets: no antibiotics bucket to take Seri''s switch - nothing copied';
  END IF;
  IF copied IS DISTINCT FROM setting THEN
    RAISE EXCEPTION 'buckets: antibiotics'' ai_agent_on is not settings.ai_agent - nothing copied';
  END IF;
END $$;
