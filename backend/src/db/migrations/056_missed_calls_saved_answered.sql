-- Calls to us that nobody took, saved as answered - E12, 2026-12-24.
-- docs/TWILIO.md, "Calls whose end never came"; docs/PAY-PER-CALL.md.
--
-- A caller who hung up before anyone took their call - during the recording
-- notice, before anything rang - left no end report: the ring's own report comes
-- only once a ring has begun. The call stayed open until the left-open sweep
-- asked Twilio, whose record of the caller's side read `completed` - our server
-- picked up to play the notice - and the call was saved `answered`, nobody on it.
-- So a list customer's call back never showed on the queue's Missed calls card,
-- and a new caller's was never first in the queue. The sweep now ends a call to
-- us by who took it (`incomingEnd`); this corrects the ones already saved.
--
-- Which: an inbound call saved `answered` with no agent. Answered by a person, a
-- call to us always names one - the person it rang, or the first to accept a ring
-- to everyone - so these were missed. Each becomes `missed`, no talk time, with a
-- `call.outcome_corrected` record keeping what it was, in the same statement.
-- Nothing else is done for them now: no text and no callback, days late.
--
-- A lead's call that rang one agent names that agent from the start, so one of
-- those wrongly saved cannot be told from the data and is left as it is.
--
-- The code before this deploy runs on unchanged.

WITH wrong AS (
  SELECT id, lead_id, list_customer_id, duration_sec
  FROM calls
  WHERE direction = 'inbound' AND outcome = 'answered' AND agent_id IS NULL
),
corrected AS (
  UPDATE calls c SET outcome = 'missed', duration_sec = 0
  FROM wrong w
  WHERE c.id = w.id
  RETURNING c.id
)
INSERT INTO activity_log (action, actor_id, lead_id, list_customer_id, detail)
SELECT 'call.outcome_corrected', NULL, w.lead_id, w.list_customer_id,
       jsonb_build_object('callId', w.id, 'from', 'answered', 'to', 'missed', 'durationSecWas', w.duration_sec,
                          'because', 'nobody_took_it', 'migration', '056')
FROM wrong w
JOIN corrected c ON c.id = w.id
ORDER BY w.id;
