-- A list customer's details and texts - C03, 2026-12-15. docs/CALL-LISTS.md,
-- "The form" and "Data"; docs/SCHEMA.md, `list_customer_details`, `list_texts`.
--
-- A customer who presses 2 gets one text with a link to a form; the form's
-- answers, or a rep's on a call, are their details: phone, email, mailing
-- address and how they want to hear from the client (Jeel, 2026-12-14). Every
-- version is kept - the newest is the customer's details - so the table is
-- add-only (docs/AUDIT.md).
--
-- The text cannot go in `messages`: a list customer is not a lead, `messages.lead_id`
-- is not null, and every lead's thread reads that table. So `list_texts` holds it:
-- its words as sent, its state and EZ Texting's id. One text per customer that has
-- not failed - a text EZ Texting refused stays, and a later press sends a new one
-- (C17). Only its state - once, away from `sending` - and EZ Texting's id - once,
-- when it comes - are ever written after; never deleted.
--
-- Additive only: two new tables. Nothing writes them until C17 (the text), C18
-- (the form) and C24 (a rep's details).

-- 1. Details --------------------------------------------------------------------

CREATE TABLE list_customer_details (
  id               SERIAL PRIMARY KEY,
  list_customer_id INTEGER NOT NULL,
  -- Who gave them: the customer on the form, or a rep on the customer's page.
  source           TEXT NOT NULL,
  -- The rep - none for the form, which is the customer's own.
  user_id          INTEGER,
  -- E.164.
  phone            TEXT,
  email            TEXT,
  street           TEXT,
  apt              TEXT,
  city             TEXT,
  -- Two letters: a state's, or DC.
  state            TEXT,
  -- 5 digits, or 9 for a ZIP+4, stored without its dash.
  zip              TEXT,
  -- How they want to hear from the client - asked on the form only; a rep sets
  -- the customer's status instead (`list_customers.status`).
  contact_by       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT list_customer_details_customer_fk FOREIGN KEY (list_customer_id) REFERENCES list_customers (id),
  CONSTRAINT list_customer_details_user_fk FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT list_customer_details_source_known CHECK (source IN ('form', 'rep')),
  CONSTRAINT list_customer_details_by_whom CHECK ((user_id IS NOT NULL) = (source = 'rep')),
  CONSTRAINT list_customer_details_contact_by_known CHECK (contact_by IN ('sms', 'email')),
  CONSTRAINT list_customer_details_contact_by_form CHECK ((contact_by IS NOT NULL) = (source = 'form')),
  CONSTRAINT list_customer_details_phone_shape CHECK (phone ~ '^\+[0-9]{8,15}$'),
  CONSTRAINT list_customer_details_state_shape CHECK (state ~ '^[A-Z]{2}$'),
  CONSTRAINT list_customer_details_zip_shape CHECK (zip ~ '^[0-9]{5}([0-9]{4})?$'),
  CONSTRAINT list_customer_details_lengths CHECK (
    char_length(email) BETWEEN 1 AND 200 AND char_length(street) BETWEEN 1 AND 200
    AND char_length(apt) BETWEEN 1 AND 200 AND char_length(city) BETWEEN 1 AND 200
  )
);

-- A customer's newest details first.
CREATE INDEX list_customer_details_customer_idx ON list_customer_details (list_customer_id, created_at DESC);

CREATE TRIGGER list_customer_details_add_only BEFORE UPDATE OR DELETE ON list_customer_details
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- 2. Texts ----------------------------------------------------------------------

CREATE TABLE list_texts (
  id               SERIAL PRIMARY KEY,
  list_customer_id INTEGER NOT NULL,
  -- The words as sent, the link in them.
  body             TEXT NOT NULL,
  -- `sending` while EZ Texting is asked; then `sent`, `failed` - refused - or
  -- `blocked`, the number on the do-not-call list, so nothing went.
  state            TEXT NOT NULL DEFAULT 'sending',
  ezt_message_id   TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT list_texts_customer_fk FOREIGN KEY (list_customer_id) REFERENCES list_customers (id),
  CONSTRAINT list_texts_state_known CHECK (state IN ('sending', 'sent', 'failed', 'blocked'))
);

-- One text per customer that has not failed: a failed one stays, and a later press
-- sends a new one.
CREATE UNIQUE INDEX list_texts_one_live_per_customer ON list_texts (list_customer_id) WHERE state <> 'failed';

-- Only the state - once, away from `sending` - and EZ Texting's id - once, when it
-- comes - are written after; every other column, compared as a whole row, stays
-- as it was, so a column added later is covered too (028's pattern).
CREATE FUNCTION list_texts_state_only() RETURNS trigger AS $$
BEGIN
  IF to_jsonb(NEW) - 'state' - 'ezt_message_id' IS DISTINCT FROM to_jsonb(OLD) - 'state' - 'ezt_message_id' THEN
    RAISE EXCEPTION 'list_texts: only a text''s state and EZ Texting''s id can be written'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND OLD.state <> 'sending' THEN
    RAISE EXCEPTION 'list_texts: a text''s state changes once, from sending'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.ezt_message_id IS NOT NULL AND NEW.ezt_message_id IS DISTINCT FROM OLD.ezt_message_id THEN
    RAISE EXCEPTION 'list_texts: EZ Texting''s id cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER list_texts_state_only BEFORE UPDATE ON list_texts
  FOR EACH ROW EXECUTE FUNCTION list_texts_state_only();
CREATE TRIGGER list_texts_never_deleted BEFORE DELETE ON list_texts
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
