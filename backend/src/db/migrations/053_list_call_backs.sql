-- A call-list customer calling back - E09, 2026-12-22. docs/PAY-PER-CALL.md, "Who
-- is calling"; docs/CALL-LISTS.md.
--
-- The robot's list calls show our number, and a customer who rings it back wants
-- to talk: everyone free rings, and the call is theirs - a `calls` row naming the
-- list customer, inbound. Until now a list customer's call could only be the
-- robot's (048), so that check widens to inbound. A try is the robot's alone: an
-- inbound call never settles one, and the check that kept a settled try to list
-- calls now keeps it to the robot's.
--
-- No row changes: every list customer's call so far is automated. The code before
-- this deploy never writes an inbound one, so it runs on unchanged.

ALTER TABLE calls DROP CONSTRAINT calls_list_call_is_automated;
ALTER TABLE calls ADD CONSTRAINT calls_list_call_automated_or_inbound
  CHECK (list_customer_id IS NULL OR direction IN ('automated', 'inbound'));

ALTER TABLE calls DROP CONSTRAINT calls_try_settled_only_list;
ALTER TABLE calls ADD CONSTRAINT calls_try_settled_only_list
  CHECK (try_settled_at IS NULL OR (list_customer_id IS NOT NULL AND direction = 'automated'));
