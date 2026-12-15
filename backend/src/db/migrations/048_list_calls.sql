-- A call for a list customer - C02, 2026-12-15. docs/CALL-LISTS.md, "Data" and
-- "What a list call shares with Seri's"; docs/SCHEMA.md, `calls`.
--
-- Who is busy, the hold line, the robot's room, recordings and every call's end
-- read `calls`. A list call in the same table gets all of it, rather than a second
-- table every one of them would have to read (the surveys of 2026-12-14). So a
-- call is a lead's or a list customer's - never both, never neither - and a list
-- call is `automated`, the robot's, never an agent's or one we received, and never
-- Seri's (docs/CALL-LISTS.md, rule 5).
--
-- An automated call needed a conversation (`calls_automated_has_conversation`,
-- 030): a list customer has none, so the check becomes "a conversation or a list
-- customer", and a list call never has a conversation.
--
-- New on a list call: the key the customer pressed and when (C15), and when the
-- call settled its customer's try (C10) - only ever on a list call.
--
-- One list call under way per customer: `calls_one_list_call_under_way`, unique
-- while the call has no outcome. It has no time limit - a call whose end Twilio
-- never reports holds it until the left-open sweep (`callsLeftOpen`,
-- db/calls.ts) asks Twilio for its record, or, for one Twilio never confirmed
-- placing, `closeUnplacedCalls` (db/auto-dial.ts) closes it.
--
-- **The code before it runs unchanged:** it always writes a lead, which every
-- new check allows, and every existing row has a lead and no list customer. No
-- row is changed: a `NOT NULL` is relaxed, columns added, checks every row meets.
-- Nothing places a list call until C12, and `call_lists_on` (047) is off.

-- 1. A lead's or a list customer's ----------------------------------------------

ALTER TABLE calls ALTER COLUMN lead_id DROP NOT NULL;
ALTER TABLE calls ADD COLUMN list_customer_id INTEGER;
ALTER TABLE calls ADD CONSTRAINT calls_list_customer_fk
  FOREIGN KEY (list_customer_id) REFERENCES list_customers (id);
ALTER TABLE calls ADD CONSTRAINT calls_one_party
  CHECK (num_nonnulls(lead_id, list_customer_id) = 1);
ALTER TABLE calls ADD CONSTRAINT calls_list_call_is_automated
  CHECK (list_customer_id IS NULL OR direction = 'automated');

-- 2. What an automated call is for: a conversation, or a list customer ----------

ALTER TABLE calls DROP CONSTRAINT calls_automated_has_conversation;
ALTER TABLE calls ADD CONSTRAINT calls_automated_has_source
  CHECK (direction <> 'automated' OR conversation_id IS NOT NULL OR list_customer_id IS NOT NULL);
ALTER TABLE calls ADD CONSTRAINT calls_list_call_no_conversation
  CHECK (list_customer_id IS NULL OR conversation_id IS NULL);
ALTER TABLE calls ADD CONSTRAINT calls_list_call_not_seri
  CHECK (list_customer_id IS NULL OR ai_started_at IS NULL);

-- 3. The key pressed, and the try settled - a list call's alone ------------------

ALTER TABLE calls ADD COLUMN key_pressed TEXT;
ALTER TABLE calls ADD COLUMN pressed_at TIMESTAMPTZ;
ALTER TABLE calls ADD COLUMN try_settled_at TIMESTAMPTZ;
ALTER TABLE calls ADD CONSTRAINT calls_key_pressed_known
  CHECK (key_pressed IN ('1', '2'));
ALTER TABLE calls ADD CONSTRAINT calls_key_only_list
  CHECK ((key_pressed IS NULL) = (pressed_at IS NULL) AND (key_pressed IS NULL OR list_customer_id IS NOT NULL));
ALTER TABLE calls ADD CONSTRAINT calls_try_settled_only_list
  CHECK (try_settled_at IS NULL OR list_customer_id IS NOT NULL);

-- 4. Indexes --------------------------------------------------------------------

-- One list call under way per customer - no time limit, as the header says.
CREATE UNIQUE INDEX calls_one_list_call_under_way ON calls (list_customer_id)
  WHERE list_customer_id IS NOT NULL AND outcome IS NULL;
-- A customer's calls, on their page and for their tries.
CREATE INDEX calls_list_customer_idx ON calls (list_customer_id)
  WHERE list_customer_id IS NOT NULL;
