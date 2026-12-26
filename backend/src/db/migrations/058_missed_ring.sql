-- A call to us rung out turns Taking calls off - F06, 2026-12-26.
-- docs/AUTO-CALL-TRANSFER.md, "Letting a transfer ring out turns it off";
-- docs/MISSED-CALLS.md, "An agent who lets a ring run out".
--
-- Jeel, 2026-12-26: an agent shown free who lets a call to us ring its 20 seconds
-- has Taking calls turned off, as one who lets a transfer ring out does (T15c) -
-- so the next caller is not kept ringing someone who is not there. The switch
-- says why it is off: `missed_ring`, beside `missed_transfer`, so the app bar
-- tells the two apart.
--
-- The check 017 wrote inline, `users_taking_calls_why_check`, is replaced by a
-- named one with the new value. No row changes; the code before this deploy
-- never writes `missed_ring`, so it runs on unchanged.

ALTER TABLE users DROP CONSTRAINT users_taking_calls_why_check;
ALTER TABLE users ADD CONSTRAINT users_taking_calls_why_known
  CHECK (taking_calls_why IN ('by_hand', 'sign_in', 'sign_out', 'missed_transfer', 'missed_ring'));
