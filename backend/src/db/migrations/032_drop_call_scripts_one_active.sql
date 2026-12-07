-- One active robot script per bucket, not one in all - B18, 2026-11-30.
-- docs/AUTO-CALL-SCRIPT.md, "The script"; docs/SCHEMA.md, `call_scripts`;
-- docs/BUCKETS.md.
--
-- `call_scripts_one_active` (015) allowed one active script in the whole table,
-- because the code read "the active script" for every call. Since B18 a call
-- reads its own bucket's - through its conversation's flow
-- (`loadScriptForCall`, db/call-script.ts) - as do the link it texts, a
-- transfer's ring and Seri's stop line; and `call_scripts_one_active_per_bucket`
-- (026) keeps that to one per bucket. So each bucket can have its own.
--
-- Only an index goes; no row changes. Safe while the old code still runs
-- between `migrate` and `up` (docs/DEPLOY.md, "Deploying"): it reads "the active
-- script", and with only antibiotics' active there is still one.

DROP INDEX call_scripts_one_active;
