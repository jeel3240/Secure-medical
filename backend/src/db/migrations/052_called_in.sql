-- A conversation begun by a call - E02, 2026-12-22. docs/PAY-PER-CALL.md, "The
-- lead it makes".
--
-- A stranger who dials a pay-per-call number is made a lead in that number's
-- bucket (E04). A lead's bucket, its missed-call line and text, and its place in
-- the queue all come from its newest conversation, so the caller gets one. None
-- of the five statuses fits: `open` is texted the questions, `completed` means
-- they were finished, `review`, `expired` and `suppressed` mean other things.
-- `called_in`: begun by the person calling us, on no question, never texted.
--
-- Only the check widens. No row changes, and the code before this deploy -
-- which never writes the new value - runs on unchanged. 001's inline check has
-- the name Postgres gave it; it is replaced by one named for what it checks.

ALTER TABLE conversations DROP CONSTRAINT conversations_status_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_status_known
  CHECK (status IN ('open', 'completed', 'expired', 'suppressed', 'review', 'called_in'));
