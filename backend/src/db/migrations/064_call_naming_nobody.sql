-- A call to us that names nobody yet - F24, 2026-12-27. docs/PAY-PER-CALL.md,
-- "Who is calling"; docs/MISSED-CALLS.md, "What Seri does on a call to us", step 5;
-- docs/SCHEMA.md, `calls`.
--
-- A hidden number ("No Caller ID") or one we cannot call back leaves nothing to
-- call back, and names no lead or list customer, so until now such a call was kept
-- only in the activity log. From F24, when nobody takes it and Seri can, she answers
-- and asks for the best number: the call is written first, naming nobody, and
-- names the lead or the customer once she has read the number back and they
-- confirmed it - or nobody, ever, when they never do.
--
-- `calls_one_party` (048) is widened for exactly that: a call names one party, or
-- none only when it is a call to us Seri could take (`seri_ready_at`). Every other
-- call still names one. No row changes; the code before this deploy writes none.

ALTER TABLE calls
  DROP CONSTRAINT calls_one_party,
  ADD CONSTRAINT calls_one_party CHECK (
    num_nonnulls(lead_id, list_customer_id) = 1
    OR (num_nonnulls(lead_id, list_customer_id) = 0 AND direction = 'inbound' AND seri_ready_at IS NOT NULL)
  );
