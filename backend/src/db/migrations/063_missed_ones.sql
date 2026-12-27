-- A list customer's 1 nobody took, on the Missed calls card - F22, 2026-12-27.
-- docs/QUEUE.md, "Missed calls"; docs/CALL-LISTS.md, "The answer and the keys";
-- docs/MISSED-CALLS.md, "When Seri answers".
--
-- A list customer who pressed 1 on the robot's call and whom nobody took - nobody
-- free, the ring run out, the hold over - goes to Seri when she can take it; when
-- she cannot, the call ends `transfer_missed` and the customer is on the Queue page's
-- Missed calls card until someone gets back to them, as a call back nobody took is
-- (055). The card is read every five seconds in every agent's browser, beside a
-- list's 100,000 robot calls: this index holds only those 1s, so the card reads a
-- handful of rows, as 055's index does for the call backs.
--
-- An index only: no row changes, and the code before this deploy runs on it
-- unchanged.

CREATE INDEX calls_list_ones_missed ON calls (list_customer_id)
  WHERE list_customer_id IS NOT NULL AND direction = 'automated' AND key_pressed = '1' AND script_result = 'transfer_missed';
