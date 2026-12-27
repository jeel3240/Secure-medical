-- Seri's next-day voicemail - F28, 2026-12-27. docs/AUTO-CALLS.md, "Voicemail";
-- docs/MISSED-CALLS.md, "The next-day call"; docs/SCHEMA.md, `buckets`.
--
-- Her next-day call (F26) that reaches a machine leaves its own message, not the
-- bucket's voicemail: it names the person, says the day they called and asks them to
-- call back - no offer in it. Each bucket's own, as its other lines are (B50):
--
-- - `call_back_voicemail_body` - `{first_name}`, said "Hi Ana," or, with no name,
--   "Hi,"; `{called_day}`, "yesterday" or "on Friday"; `{callback_number}`, our
--   number read digit by digit - required (`buckets_call_back_voicemail_has_number`).
-- - A new bucket gets a line with no brand by default, until its own is written
--   (docs/ADD-A-BUCKET.md); antibiotics' is the line Jeel checked on 2026-12-26.
--
-- Only the new column is written; the code before this deploy never reads it.

ALTER TABLE buckets
  ADD COLUMN call_back_voicemail_body TEXT NOT NULL
    DEFAULT 'Hi {first_name}, this is Seri. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!',
  ADD CONSTRAINT buckets_call_back_voicemail_has_number CHECK (position('{callback_number}' in call_back_voicemail_body) > 0);

UPDATE buckets
SET call_back_voicemail_body = 'Hi {first_name}, this is Seri from eDrugstore. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!'
WHERE key = 'antibiotics';
