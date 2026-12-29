-- Seri on a call to us and on a list customer's call, and her comeback - F07,
-- 2026-12-26. docs/MISSED-CALLS.md, "When Seri answers"; docs/SCHEMA.md, `calls`.
--
-- Phase 11 hands Seri a call nobody took: a call to us (`inbound`), a list
-- customer's 1 nobody took, and her own transfer nobody took - after which she
-- comes back on the same call. The database refused all three: her columns were an
-- automated call's alone (`calls_ai_is_automated`, 022), never a list customer's
-- (`calls_list_call_not_seri`, 048), a result an automated call's alone
-- (`calls_script_result_automated`, 014), and one set of her columns cannot hold
-- a second part.
--
-- What changes:
-- - her columns allowed on a call to us too (`calls_ai_on_automated_or_inbound`);
-- - `calls_list_call_not_seri` dropped - a list call's other checks stay;
-- - a result on a call to us that Seri could take (`calls_script_result_automated_or_seri`);
-- - `seri_ready_at`: when a call was found one Seri could take - what tells the
--   next-day call (F25) a call of this phase from an older one; never on an
--   agent's own call;
-- - `ai_back_at` and `ai_back_ended_with`: her comeback's start and end - only after
--   her first part ended, and one per call, since there is one column.
--
-- Nothing writes any of it yet (F09 on). No row changes; the code before this
-- deploy runs on it unchanged.

ALTER TABLE calls
  ADD COLUMN seri_ready_at TIMESTAMPTZ,
  ADD COLUMN ai_back_at TIMESTAMPTZ,
  ADD COLUMN ai_back_ended_with TEXT;

ALTER TABLE calls DROP CONSTRAINT calls_ai_is_automated;
ALTER TABLE calls ADD CONSTRAINT calls_ai_on_automated_or_inbound CHECK (
  direction IN ('automated', 'inbound')
  OR (ai_started_at IS NULL AND ai_knowledge_version IS NULL AND ai_ended_with IS NULL AND ai_back_at IS NULL)
);

ALTER TABLE calls DROP CONSTRAINT calls_list_call_not_seri;

ALTER TABLE calls DROP CONSTRAINT calls_script_result_automated;
ALTER TABLE calls ADD CONSTRAINT calls_script_result_automated_or_seri CHECK (
  script_result IS NULL OR direction = 'automated' OR (direction = 'inbound' AND seri_ready_at IS NOT NULL)
);

ALTER TABLE calls ADD CONSTRAINT calls_seri_ready_not_outbound CHECK (seri_ready_at IS NULL OR direction IN ('automated', 'inbound'));

ALTER TABLE calls ADD CONSTRAINT calls_ai_back_after_first CHECK (
  ai_back_at IS NULL OR (ai_started_at IS NOT NULL AND ai_ended_with IS NOT NULL AND ai_back_at >= ai_started_at)
);
ALTER TABLE calls ADD CONSTRAINT calls_ai_back_ended_after_back CHECK (ai_back_ended_with IS NULL OR ai_back_at IS NOT NULL);
ALTER TABLE calls ADD CONSTRAINT calls_ai_back_ended_with_known CHECK (
  ai_back_ended_with IN ('transfer_to_agent', 'book_callback', 'send_link', 'opt_out', 'end_call', 'fallback')
);
