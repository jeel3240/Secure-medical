-- Seri's knowledge pack per bucket - B36, 2026-11-30. docs/AI-KNOWLEDGE.md;
-- docs/SCHEMA.md, `buckets` and `calls`; docs/BUCKETS.md.
--
-- What Seri knows was three files, the same for every call. With several buckets
-- each has its own pack - a folder of the three, compiled in and named in a
-- registry (`PACKS`, ai/knowledge.ts): the production image carries only what the
-- build imported, so a bucket names its pack by key, and the API refuses to start
-- when a bucket names one that is not there (`api/index.ts`).
--
-- `buckets.knowledge_key`: its pack. Antibiotics' is `antibiotics`. Empty: no pack
-- yet, as a new bucket's until its Seri is written (B49) - Seri never calls it
-- (`callableBucketSql`, db/auto-dial.ts), and her switch for it will refuse (B35).
--
-- `calls.ai_knowledge_key`: the pack a call of hers used, beside the version she
-- already records (`ai_knowledge_version`, 022). Every call she has taken used the
-- one pack there was: antibiotics'. A key only on a call she took.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and starts her calls with a version and no key - so "a call she took has its key"
-- is not required here: B13, a deploy later, fills in any she took meanwhile and
-- adds it, as for B15's conversation.

ALTER TABLE buckets
  ADD COLUMN knowledge_key TEXT,
  ADD CONSTRAINT buckets_knowledge_key_shape CHECK (knowledge_key ~ '^[a-z][a-z0-9_]*$');

UPDATE buckets SET knowledge_key = 'antibiotics' WHERE key = 'antibiotics';

ALTER TABLE calls
  ADD COLUMN ai_knowledge_key TEXT,
  ADD CONSTRAINT calls_ai_key_only_when_started CHECK (ai_knowledge_key IS NULL OR ai_started_at IS NOT NULL);

UPDATE calls SET ai_knowledge_key = 'antibiotics' WHERE ai_started_at IS NOT NULL;
