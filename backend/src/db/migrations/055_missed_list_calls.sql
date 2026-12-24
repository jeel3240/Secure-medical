-- The queue's Missed calls card - E10, 2026-12-24. docs/PAY-PER-CALL.md, "Who is
-- calling"; docs/QUEUE.md, "Missed calls".
--
-- The Queue page lists every list customer whose call back nobody took, until
-- someone gets back to them (`missedListCalls`, `db/missed-list-calls.ts`). The
-- page asks every five seconds, in every agent's browser, and a list holds up to
-- 100,000 of the robot's calls: read through `calls_list_customer_idx`, every one
-- of them would be walked to find the few call backs missed. This index holds
-- only those - inbound, missed, a list customer's - so the card reads a handful of
-- rows however many list calls there are.
--
-- An index only: no row changes, and the code before this deploy runs on it
-- unchanged.

CREATE INDEX calls_list_call_backs_missed ON calls (list_customer_id)
  WHERE list_customer_id IS NOT NULL AND direction = 'inbound' AND outcome = 'missed';
