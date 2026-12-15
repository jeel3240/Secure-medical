-- Call lists and their customers - C01, 2026-12-15. docs/CALL-LISTS.md, "Data";
-- docs/SCHEMA.md, `call_lists`, `list_customers`, `list_customer_notes`.
--
-- A call list is a file of the client's past customers that anyone signed in
-- uploads; the robot calls each one with the list's message, 1 for a rep and 2 for
-- a text with a link to a form (Phase 9). List customers are not leads: they have a
-- table of their own and are never in the queue (Jeel, 2026-12-14). Nothing reads
-- these tables yet - the upload is C07, the calls C10 on.
--
-- Nothing may be lost (docs/AUDIT.md): every row of the file is kept, set aside or
-- not, and the file's values are never overwritten - the trigger
-- `list_customers_file_kept` refuses it, and a form's code once set. Lists and
-- customers are never deleted; a customer's notes are add-only.
--
-- `activity_log.list_customer_id` names the list customer an action was done to,
-- as `lead_id` names a lead; nothing writes it until C04.
--
-- Two settings rows: `list_call_tries`, 5, and `call_lists_on`, the server's
-- switch, off - so a deploy of `dev` before Phase 9's own (C29) starts no list
-- and places no list call. C29's migration turns it on.
--
-- Additive only: new tables, a new nullable column, new settings rows. The code
-- before it reads none of them. Nothing else changes: leads, calls and the
-- activity log keep every row as it was.

-- 1. Lists ------------------------------------------------------------------------

CREATE TABLE call_lists (
  id                  SERIAL PRIMARY KEY,
  name                TEXT NOT NULL,
  -- Whose calls these are: the bucket's voice and the room it shares (C11).
  bucket_id           INTEGER NOT NULL,
  -- The uploaded file's name, as the browser gave it.
  file_name           TEXT,
  -- The name the calls give, `{caller_name}` - a person's name, so it is typed at
  -- upload and lives here, never in the code.
  caller_name         TEXT NOT NULL,
  -- The list's lines (docs/CALL-LISTS.md, "The lines"), written at upload from the
  -- code's defaults and changeable; each change recorded with what it replaced.
  message             TEXT NOT NULL,
  ask_line            TEXT NOT NULL,
  form_sent_line      TEXT NOT NULL,
  voicemail_line      TEXT NOT NULL,
  last_voicemail_line TEXT NOT NULL,
  goodbye_line        TEXT NOT NULL,
  form_text           TEXT NOT NULL,
  state               TEXT NOT NULL DEFAULT 'draft',
  created_by          INTEGER NOT NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at          TIMESTAMPTZ,
  done_at             TIMESTAMPTZ,
  CONSTRAINT call_lists_bucket_fk FOREIGN KEY (bucket_id) REFERENCES buckets (id),
  CONSTRAINT call_lists_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id),
  CONSTRAINT call_lists_name_length CHECK (char_length(name) BETWEEN 1 AND 100),
  CONSTRAINT call_lists_caller_name_length CHECK (char_length(caller_name) BETWEEN 1 AND 50),
  CONSTRAINT call_lists_state_known CHECK (state IN ('draft', 'calling', 'paused', 'done', 'cancelled'))
);

-- 2. Their customers --------------------------------------------------------------

CREATE TABLE list_customers (
  id               SERIAL PRIMARY KEY,
  list_id          INTEGER NOT NULL,
  -- Its line in the file, from 1 after the header: the file's order.
  row_number       INTEGER NOT NULL,
  -- The file's values, as it gave them - never overwritten.
  customer_id      TEXT,
  first_name       TEXT,
  email            TEXT,
  phone_given      TEXT,
  -- The number as read, E.164; none when it could not be read (a bad number).
  phone            TEXT,
  product          TEXT,
  -- Why it is never called, decided at upload (docs/CALL-LISTS.md, "Set aside").
  set_aside        TEXT,
  tries            INTEGER NOT NULL DEFAULT 0,
  -- Calls Twilio never placed for our own reasons, in a row (C10).
  not_placed       INTEGER NOT NULL DEFAULT 0,
  next_try_at      TIMESTAMPTZ,
  result           TEXT,
  -- How the customer wants to hear from the client, and who said so: a rep, or
  -- the customer on the form.
  status           TEXT,
  status_from      TEXT,
  status_by        INTEGER,
  status_at        TIMESTAMPTZ,
  -- The email a rep confirmed, so the results show it confirmed only while it is
  -- still the newest (C24, C25).
  email_checked    TEXT,
  email_checked_by INTEGER,
  email_checked_at TIMESTAMPTZ,
  -- The form's link: an unguessable code, and when it stops working (C17).
  form_code        TEXT,
  form_expires_at  TIMESTAMPTZ,
  CONSTRAINT list_customers_list_fk FOREIGN KEY (list_id) REFERENCES call_lists (id),
  CONSTRAINT list_customers_status_by_fk FOREIGN KEY (status_by) REFERENCES users (id),
  CONSTRAINT list_customers_email_checked_by_fk FOREIGN KEY (email_checked_by) REFERENCES users (id),
  CONSTRAINT list_customers_one_per_row UNIQUE (list_id, row_number),
  CONSTRAINT list_customers_set_aside_known CHECK (set_aside IN ('dnc', 'bad_number', 'duplicate', 'already_lead', 'other_list')),
  CONSTRAINT list_customers_tries_counted CHECK (tries >= 0),
  CONSTRAINT list_customers_not_placed_counted CHECK (not_placed >= 0),
  CONSTRAINT list_customers_result_known CHECK (result IN ('reached', 'form_sent', 'form_filled', 'not_reached', 'stopped_dnc', 'stopped_lead')),
  CONSTRAINT list_customers_status_known CHECK (status IN ('sms', 'email', 'remove')),
  CONSTRAINT list_customers_status_from_known CHECK (status_from IN ('rep', 'form')),
  -- A number that could not be read is a bad number, and a bad number has none:
  -- the upload writes `set_aside` in the insert itself, so this holds row by row.
  CONSTRAINT list_customers_phone_read CHECK ((phone IS NULL) = (set_aside IS NOT DISTINCT FROM 'bad_number')),
  -- A row set aside is never called: no try, no call not placed, no result, no form.
  CONSTRAINT list_customers_set_aside_never_called CHECK (
    set_aside IS NULL OR (tries = 0 AND not_placed = 0 AND result IS NULL AND form_code IS NULL)
  ),
  -- A status with where it came from and when; with who exactly when a rep set it.
  CONSTRAINT list_customers_status_by_whom CHECK (
    (status IS NULL AND status_from IS NULL AND status_at IS NULL AND status_by IS NULL)
    OR (status IS NOT NULL AND status_from IS NOT NULL AND status_at IS NOT NULL
        AND (status_by IS NOT NULL) = (status_from = 'rep'))
  ),
  CONSTRAINT list_customers_email_checked_by_whom CHECK (num_nulls(email_checked, email_checked_by, email_checked_at) IN (0, 3)),
  CONSTRAINT list_customers_form_whole CHECK ((form_code IS NULL) = (form_expires_at IS NULL))
);

-- A link opens one customer's form.
CREATE UNIQUE INDEX list_customers_form_code_key ON list_customers (form_code) WHERE form_code IS NOT NULL;
-- Who is due in a list, in its order: fewest calls not placed, fewest tries, the
-- file's order (docs/CALL-LISTS.md, "Tries") - only the customers still to call.
CREATE INDEX list_customers_due_idx ON list_customers (list_id, not_placed, tries, row_number)
  WHERE set_aside IS NULL AND result IS NULL;
-- A number in another list, on the DNC list or a lead's (C07, C10).
CREATE INDEX list_customers_phone_idx ON list_customers (phone);

-- 3. Notes on a customer ----------------------------------------------------------

CREATE TABLE list_customer_notes (
  id               SERIAL PRIMARY KEY,
  list_customer_id INTEGER NOT NULL,
  author_id        INTEGER NOT NULL,
  body             TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT list_customer_notes_customer_fk FOREIGN KEY (list_customer_id) REFERENCES list_customers (id),
  CONSTRAINT list_customer_notes_author_fk FOREIGN KEY (author_id) REFERENCES users (id)
);

-- A customer's notes, oldest first, on their page (C22).
CREATE INDEX list_customer_notes_customer_idx ON list_customer_notes (list_customer_id, created_at);

-- 4. Nothing lost -----------------------------------------------------------------
--
-- The file's values and where a row sits in it are never written over, nor a
-- form's code once given: the link texted to the customer is theirs for its month.
-- Everything else on the row - tries, result, status - changes as the list runs,
-- each change recorded in the activity log by the code that makes it.

CREATE FUNCTION list_customers_file_kept() RETURNS trigger AS $$
BEGIN
  IF (NEW.list_id, NEW.row_number, NEW.customer_id, NEW.first_name, NEW.email, NEW.phone_given, NEW.phone, NEW.product)
     IS DISTINCT FROM
     (OLD.list_id, OLD.row_number, OLD.customer_id, OLD.first_name, OLD.email, OLD.phone_given, OLD.phone, OLD.product) THEN
    RAISE EXCEPTION 'list_customers: the file''s values cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.form_code IS NOT NULL AND NEW.form_code IS DISTINCT FROM OLD.form_code THEN
    RAISE EXCEPTION 'list_customers: a form''s code cannot be changed'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER list_customers_file_kept BEFORE UPDATE ON list_customers
  FOR EACH ROW EXECUTE FUNCTION list_customers_file_kept();
CREATE TRIGGER list_customers_never_deleted BEFORE DELETE ON list_customers
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER call_lists_never_deleted BEFORE DELETE ON call_lists
  FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER list_customer_notes_add_only BEFORE UPDATE OR DELETE ON list_customer_notes
  FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- 5. The activity log names a list customer ----------------------------------------

ALTER TABLE activity_log ADD COLUMN list_customer_id INTEGER;
ALTER TABLE activity_log ADD CONSTRAINT activity_log_list_customer_fk
  FOREIGN KEY (list_customer_id) REFERENCES list_customers (id);
-- A customer's history, on their page (C22).
CREATE INDEX activity_log_list_customer_idx ON activity_log (list_customer_id, at)
  WHERE list_customer_id IS NOT NULL;

-- 6. Settings ---------------------------------------------------------------------
--
-- Tries per customer, read as 5 unless a whole number from 1 to 10 (C10); and the
-- server's switch for list calls, off until Phase 9 is deployed whole (C29).

INSERT INTO settings (key, value) VALUES ('list_call_tries', '5')
ON CONFLICT (key) DO NOTHING;
INSERT INTO settings (key, value) VALUES ('call_lists_on', 'false')
ON CONFLICT (key) DO NOTHING;
