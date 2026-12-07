-- Robot calls switched per bucket - B34, 2026-11-30. docs/AUTO-CALLS.md, "When a
-- lead is called"; docs/SCHEMA.md, `buckets`; docs/BUCKETS.md.
--
-- The dialler called every lead due, whatever their bucket. With several buckets,
-- each has its own switch, and a new bucket starts with its calls off (BUCKETS.md,
-- "What each bucket has"). The dialler calls a conversation only when its bucket's
-- calls are on (`db/auto-dial.ts`), and the call is refused again under the lead's
-- lock if they are not (`startAutomatedCall`, `bucket_off`).
--
-- `calls_on`: the switch. Antibiotics' on - its calls go out today - every other
-- bucket's off until someone switches it on (`npm run bucket -- calls <key> on`).
-- `calls_since`: when it was last switched on. Its leads that arrived after it are
-- called before those already waiting then, as `settings.auto_calls_since` does
-- for the whole app - the later of the two counts - so switching a second bucket
-- on does not let its backlog crowd out the first's new leads (T27). Antibiotics'
-- is `auto_calls_since`, the start its calls have had all along - so the order is
-- what it was - or none when that row is missing or not a time as the worker
-- writes it (ISO 8601, UTC: `NOW_TEXT`), the dialler then writing or refusing it
-- as it does today (`autoCallsSince`). Only that form is copied: Postgres reads
-- words like 'yesterday' as times, where the code refuses them.
--
-- Additive: the code from before this migration reads neither column, so it runs
-- on while this deploys (docs/DEPLOY.md, "Deploying").

ALTER TABLE buckets
  ADD COLUMN calls_on BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN calls_since TIMESTAMPTZ;

UPDATE buckets
SET calls_on = true,
    calls_since = (SELECT CASE WHEN value ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$'
                                    AND pg_input_is_valid(value, 'timestamptz')
                               THEN value::timestamptz END
                   FROM settings WHERE key = 'auto_calls_since')
WHERE key = 'antibiotics';
