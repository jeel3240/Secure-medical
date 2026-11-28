-- Arrivals: each time a person is taken into a bucket - B09, 2026-11-28.
-- docs/BUCKETS.md, "The database"; docs/SCHEMA.md, `bucket_arrivals`.
--
-- Which buckets a person is in, and since when, has had no home: the lead row
-- says when its contact was created in EZ Texting and its source, once, and a
-- phone that arrives again is skipped with no trace. From here each taking-in is
-- one row - today's poller writes one for each new lead (`recordArrival`,
-- db/arrivals.ts), and for each person who comes back once a bucket can tell
-- (B23).
--
-- Nothing reads it yet: "Received" and "Source" move to it in B11, the timeline
-- in B12; `leads.source` and `ezt_added_at` go in B13, once production runs code
-- that no longer reads them.
--
-- Add-only, like the activity log (docs/AUDIT.md): an arrival is never changed
-- or deleted, except that its `moved_at` is filled in once, when the person is
-- moved to the bucket's "- taken" group (B24).
--
-- Every lead there is gets its arrival here, in its first conversation's bucket
-- - antibiotics for every one, the only bucket there has been - dated with its
-- "Received" of today, so B11 changes no lead's date. A lead with no
-- conversation (made by a script, never by intake) gets none. It stops,
-- changing nothing, unless each lead with a conversation got exactly one.
--
-- Not covered: a lead the old code takes in between `migrate` and `up`
-- (docs/DEPLOY.md, "Deploying") gets no arrival. B13 fills those in, by this
-- migration's rule, before it removes the columns they come from.

-- 1. The table ------------------------------------------------------------------

CREATE TABLE bucket_arrivals (
  id              BIGSERIAL PRIMARY KEY,
  lead_id         INTEGER NOT NULL,
  bucket_id       INTEGER NOT NULL,
  -- When we took them in.
  arrived_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The contact's `createdAt` in EZ Texting, and its `source`, as they were then.
  ezt_added_at    TIMESTAMPTZ,
  source          TEXT,
  -- What taking them in did. `started`: a new conversation in this bucket.
  -- `blocked`: on do-not-call or opted out, so never asked anything. `held`:
  -- active in another bucket (the Needs review · 2 buckets tag); `wrong_number`;
  -- `mid_flow`: already answering this bucket's questions - B22, B23.
  result          TEXT NOT NULL,
  -- The conversation it started, when it started one: a `started` arrival's, and
  -- a new blocked lead's suppressed one.
  conversation_id INTEGER,
  -- When the person was moved to the bucket's "- taken" group; empty until then
  -- (B24).
  moved_at        TIMESTAMPTZ,
  CONSTRAINT bucket_arrivals_lead_fk FOREIGN KEY (lead_id) REFERENCES leads (id),
  CONSTRAINT bucket_arrivals_bucket_fk FOREIGN KEY (bucket_id) REFERENCES buckets (id),
  CONSTRAINT bucket_arrivals_conversation_fk FOREIGN KEY (conversation_id) REFERENCES conversations (id),
  CONSTRAINT bucket_arrivals_result_known CHECK (result IN ('started', 'held', 'blocked', 'wrong_number', 'mid_flow')),
  CONSTRAINT bucket_arrivals_started_has_conversation CHECK (result <> 'started' OR conversation_id IS NOT NULL)
);

-- One arrival not yet moved per person and bucket: a move that failed is retried
-- on the next read, never a second arrival and never a second text (B24).
CREATE UNIQUE INDEX bucket_arrivals_one_unmoved ON bucket_arrivals (lead_id, bucket_id) WHERE moved_at IS NULL;

-- A person's newest arrival - their "Received" (B11).
CREATE INDEX bucket_arrivals_lead_newest_idx ON bucket_arrivals (lead_id, arrived_at DESC, id DESC);

-- 2. Its conversation is its own --------------------------------------------------
--
-- A conversation's bucket is its flow's (026). An arrival names both a bucket and
-- a conversation, so it could name another lead's conversation or another
-- bucket's; the database refuses. A conversation that does not exist is left to
-- the foreign key, which runs after this.

CREATE FUNCTION bucket_arrivals_conversation_matches() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM conversations c JOIN flows f ON f.id = c.flow_id
    WHERE c.id = NEW.conversation_id AND (c.lead_id <> NEW.lead_id OR f.bucket_id <> NEW.bucket_id)
  ) THEN
    RAISE EXCEPTION 'bucket_arrivals: conversation % is not lead %''s in bucket %', NEW.conversation_id, NEW.lead_id, NEW.bucket_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER bucket_arrivals_conversation_matches BEFORE INSERT ON bucket_arrivals
  FOR EACH ROW EXECUTE FUNCTION bucket_arrivals_conversation_matches();

-- 3. Add-only -------------------------------------------------------------------
--
-- The model is `refuse_change()` (006), which refuses every delete here too. An
-- update may only fill in an empty `moved_at`; every other column, compared as a
-- whole row, must stay as it was - so a column added later is covered too.

CREATE FUNCTION bucket_arrivals_moved_once() RETURNS trigger AS $$
BEGIN
  IF OLD.moved_at IS NOT NULL THEN
    RAISE EXCEPTION 'bucket_arrivals: a moved arrival cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF to_jsonb(NEW) - 'moved_at' IS DISTINCT FROM to_jsonb(OLD) - 'moved_at' THEN
    RAISE EXCEPTION 'bucket_arrivals: only an arrival''s moved_at can be written'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER bucket_arrivals_moved_once BEFORE UPDATE ON bucket_arrivals
  FOR EACH ROW EXECUTE FUNCTION bucket_arrivals_moved_once();
CREATE TRIGGER bucket_arrivals_never_deleted BEFORE DELETE ON bucket_arrivals
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- 4. Every lead so far arrived once ---------------------------------------------
--
-- Its conversation is its first: what taking it in started - `blocked` when that
-- was a suppressed one, a number saved so its arrival is visible and never
-- asked. Its bucket is that conversation's flow's - antibiotics, as every flow
-- is (026) - so the two cannot disagree. Dated `COALESCE(ezt_added_at,
-- created_at)`, the lead's "Received" today (RECEIVED_SQL, db/lead-state.ts),
-- so it reads the same from here. Not moved: nobody has been moved yet (B25
-- closes these).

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
ORDER BY l.id;

DO $$
DECLARE
  wrong integer;
BEGIN
  SELECT count(*) INTO wrong
  FROM leads l
  WHERE EXISTS (SELECT 1 FROM conversations c WHERE c.lead_id = l.id)
    AND (SELECT count(*) FROM bucket_arrivals a WHERE a.lead_id = l.id) <> 1;
  IF wrong > 0 THEN
    RAISE EXCEPTION 'bucket_arrivals: % lead(s) with a conversation did not get exactly one arrival', wrong;
  END IF;
END $$;
