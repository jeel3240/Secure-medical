-- A callback for a list customer - F08, 2026-12-26. docs/CALLBACKS.md, "A list
-- customer's callback"; docs/MISSED-CALLS.md, "What is saved".
--
-- Phase 11: Seri, answering a list customer whose call or 1 nobody took, books the
-- time they gave (F15, F22). A list customer stays a list customer
-- (docs/CALL-LISTS.md, rule 1), so the callback names them, not a lead: until now
-- `callbacks.lead_id` was NOT NULL (001) and none could.
--
-- - `list_customer_id`, a foreign key; `lead_id` nullable; exactly one of the two
--   (`callbacks_one_party`);
-- - a list customer's callback is Seri's kind alone, naming its call
--   (`callbacks_list_customer_ai_only` - `callbacks_ai_names_its_call` already ties
--   `ai_booked` to a call);
-- - one open per list customer (`callbacks_one_open_per_list_customer`).
--
-- No row changes; the code before this deploy writes none and reads callbacks by
-- their lead, so it runs on unchanged.

ALTER TABLE callbacks
  ADD COLUMN list_customer_id INTEGER CONSTRAINT callbacks_list_customer_fk REFERENCES list_customers (id),
  ALTER COLUMN lead_id DROP NOT NULL,
  ADD CONSTRAINT callbacks_one_party CHECK (num_nonnulls(lead_id, list_customer_id) = 1),
  ADD CONSTRAINT callbacks_list_customer_ai_only CHECK (list_customer_id IS NULL OR reason = 'ai_booked');

CREATE UNIQUE INDEX callbacks_one_open_per_list_customer ON callbacks (list_customer_id)
  WHERE list_customer_id IS NOT NULL AND done_at IS NULL;
