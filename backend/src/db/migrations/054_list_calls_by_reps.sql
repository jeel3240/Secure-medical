-- A rep calls a list customer - E11, 2026-12-24. docs/PAY-PER-CALL.md, "Who is
-- calling"; docs/CALL-LISTS.md, "The customer's page".
--
-- A list customer who rang back and was missed is called back by a rep, from their
-- page (E10's card points there). Until now a list customer's call could be the
-- robot's or theirs to us only (048, 053): with a rep's outbound call allowed too,
-- every direction there is is allowed, so the check is dropped, not widened.
--
-- What keeps a list call's shape stays: no conversation
-- (`calls_list_call_no_conversation`), never Seri's (`calls_list_call_not_seri`), a
-- settled try only on the robot's (`calls_try_settled_only_list`), one call under
-- way per customer (`calls_one_list_call_under_way`), and an outbound call names its
-- agent (`calls_outbound_has_agent`).
--
-- No row changes. The code before this deploy never writes a rep's call to a list
-- customer, so it runs on unchanged.

ALTER TABLE calls DROP CONSTRAINT calls_list_call_automated_or_inbound;
