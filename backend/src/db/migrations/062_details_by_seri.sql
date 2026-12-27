-- A list customer's details by Seri - F15, 2026-12-26. docs/CALL-LISTS.md, "The
-- customer's page"; docs/MISSED-CALLS.md, "What is saved"; docs/SCHEMA.md,
-- `list_customer_details`.
--
-- On a call to us nobody took, Seri takes down a list customer's email and reads it
-- back (F12, F14). One they confirm that differs from the newest we hold becomes a
-- new version of their details - the third way a version comes, beside the form and
-- a rep (049). A version is still add-only (docs/AUDIT.md): the file's email and
-- every older version stay as they were.
--
-- - `source` takes `seri` (`list_customer_details_source_known` widened);
-- - `call_id` names the call she heard it on - set exactly for hers
--   (`list_customer_details_seri_names_its_call`), so each version says where it
--   came from: the form, a rep (`user_id`), or Seri's call;
-- - no user (`list_customer_details_by_whom` already holds: a user only for a rep's)
--   and no `contact_by` (`list_customer_details_contact_by_form`: the form's alone).
--
-- No row changes: every version so far is the form's or a rep's, with no call. The
-- code before this deploy writes neither.

ALTER TABLE list_customer_details
  ADD COLUMN call_id INTEGER CONSTRAINT list_customer_details_call_fk REFERENCES calls (id),
  DROP CONSTRAINT list_customer_details_source_known,
  ADD CONSTRAINT list_customer_details_source_known CHECK (source IN ('form', 'rep', 'seri')),
  ADD CONSTRAINT list_customer_details_seri_names_its_call CHECK ((call_id IS NOT NULL) = (source = 'seri'));
