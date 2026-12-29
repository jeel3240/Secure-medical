-- Seri's next-day call - F25, 2026-12-27. docs/MISSED-CALLS.md, "The next-day call";
-- docs/AUTO-CALLS.md, "The next-day call"; docs/SCHEMA.md, `calls`.
--
-- A person whose call Seri could take and who hung up before giving a time - on
-- her, or before she answered - gets her call on the next calling day. That call is
-- an automated call like her own, and names the call it returns:
--
-- - `call_back_of` - the call it returns, a call of ours (`calls_call_back_of_fk`);
--   only on an automated call (`calls_call_back_automated`); one per call it returns
--   (`calls_one_call_back_per_call`) - each missed call gets one, ever.
-- - `calls_one_automated_per_conversation` (030) leaves next-day calls out: a lead
--   already called by the robot for a conversation may still get the one that
--   returns their call to us. Rebuilt with that one condition more.
-- - `calls_seri_ready` - the calls Seri could take, the next-day read's candidates,
--   so it never walks every call.
--
-- No row changes: nothing writes `call_back_of` until F26. The code before this
-- deploy writes none, and every call it writes still meets the rebuilt index.

ALTER TABLE calls
  ADD COLUMN call_back_of INTEGER CONSTRAINT calls_call_back_of_fk REFERENCES calls (id),
  ADD CONSTRAINT calls_call_back_automated CHECK (call_back_of IS NULL OR direction = 'automated');

CREATE UNIQUE INDEX calls_one_call_back_per_call ON calls (call_back_of) WHERE call_back_of IS NOT NULL;

DROP INDEX calls_one_automated_per_conversation;
CREATE UNIQUE INDEX calls_one_automated_per_conversation ON calls (conversation_id)
  WHERE direction = 'automated' AND script_result IS DISTINCT FROM 'not_placed' AND call_back_of IS NULL;

CREATE INDEX calls_seri_ready ON calls (id) WHERE seri_ready_at IS NOT NULL AND call_back_of IS NULL;
