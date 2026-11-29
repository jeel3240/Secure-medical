-- Each robot call knows the conversation it was placed for - B15, 2026-11-29.
-- docs/SCHEMA.md, `calls`; docs/AUTO-CALLS.md, "How a call is placed";
-- docs/BUCKETS.md.
--
-- A call stores its lead and nothing more, so nothing ties a robot call to a
-- conversation - nor, through its flow, to a bucket or a script. With several
-- buckets each conversation gets its own call (B17), the call reads its bucket's
-- script (B18), and a call's answers stop only its own conversation's questions
-- (B16). From here the robot writes the conversation with the call
-- (`startAutomatedCall`, db/auto-calls.ts).
--
-- `conversation_id`: the conversation an automated call was placed for. Agent and
-- incoming calls have none - a call to or from a person is about the person, not
-- one bucket. It must be the call's own lead's: the foreign key is on the pair,
-- as a choice is held to its own flow's questions (012).
--
-- Filled in here for every automated call with its lead's newest conversation
-- started at or before the call - the conversation it was placed for, as the
-- robot calls a lead whose newest conversation is open. It stops, changing
-- nothing, if an automated call is left without one: a call older than all of
-- its lead's conversations, which the robot never makes.
--
-- **The old code still runs while this migrates** (docs/DEPLOY.md, "Deploying"),
-- and it places calls without the column. So a call written without one is given
-- it, by the rule above (`calls_conversation_bridge`): its call goes ahead, and
-- every automated call has its conversation from here on. B13, in a deploy after
-- production runs the code that writes it, drops the bridge.
--
-- What it does not change: no value already in `calls`, and no other table but
-- the unique pair on `conversations` the foreign key needs. One automated call per
-- lead (`calls_one_automated_per_lead`, 014) stays until B17; one per
-- conversation is added beside it, with the same exception.

-- 1. The column, filled in --------------------------------------------------------

ALTER TABLE calls ADD COLUMN conversation_id INTEGER;

UPDATE calls k
SET conversation_id = (
  SELECT c.id FROM conversations c
  WHERE c.lead_id = k.lead_id AND c.created_at <= COALESCE(k.started_at, k.created_at)
  ORDER BY c.created_at DESC, c.id DESC
  LIMIT 1
)
WHERE k.direction = 'automated';

DO $$
DECLARE
  missing integer;
BEGIN
  SELECT count(*) INTO missing FROM calls WHERE direction = 'automated' AND conversation_id IS NULL;
  IF missing > 0 THEN
    RAISE EXCEPTION 'calls: % automated call(s) found no conversation of their lead started at or before them', missing;
  END IF;
END $$;

-- 2. Its rules ---------------------------------------------------------------------

-- The pair the foreign key points at: a conversation's id is already unique, so
-- this only lets a call name the lead with it.
ALTER TABLE conversations ADD CONSTRAINT conversations_id_lead_key UNIQUE (id, lead_id);

ALTER TABLE calls
  ADD CONSTRAINT calls_conversation_fk FOREIGN KEY (conversation_id, lead_id) REFERENCES conversations (id, lead_id),
  -- A robot call is placed for a conversation; a person's call need not be.
  ADD CONSTRAINT calls_automated_has_conversation CHECK (direction <> 'automated' OR conversation_id IS NOT NULL);

-- A conversation's calls - what B16-B18 read.
CREATE INDEX calls_conversation_idx ON calls (conversation_id);

-- One automated call per conversation, and the same exception as 014's per lead:
-- a call Twilio never placed (`not_placed`) is not the conversation's call once it
-- has ended so. Beside the per-lead index, which B17 drops.
CREATE UNIQUE INDEX calls_one_automated_per_conversation ON calls (conversation_id)
  WHERE direction = 'automated' AND script_result IS DISTINCT FROM 'not_placed';

-- 3. The bridge, for the code before this ---------------------------------------------
--
-- An automated call written without a conversation gets its lead's newest one
-- started at or before it, as above. A lead with none is left without, and
-- `calls_automated_has_conversation` refuses the call. A call that names its
-- conversation keeps it.

CREATE FUNCTION calls_conversation_bridge() RETURNS trigger AS $$
BEGIN
  NEW.conversation_id := (
    SELECT c.id FROM conversations c
    WHERE c.lead_id = NEW.lead_id AND c.created_at <= COALESCE(NEW.started_at, now())
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 1
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER calls_conversation_bridge BEFORE INSERT ON calls
  FOR EACH ROW WHEN (NEW.direction = 'automated' AND NEW.conversation_id IS NULL)
  EXECUTE FUNCTION calls_conversation_bridge();
