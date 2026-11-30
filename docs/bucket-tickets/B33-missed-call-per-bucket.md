# B33 · Missed-call text and line per bucket

**Goal:** when a lead's call to us goes unanswered, the line they hear and the text
they get are their own bucket's.

**Why:** the text is one `settings` row, `message_missed_call`, and the spoken line is
a constant, `MISSED_CALL_SPEECH` (`backend/src/core/calls.ts`), that names eDrugstore
(review, 2026-11-27). A weight-loss lead would hear and read antibiotics' brand.

**Depends on:** B07 · **Size:** S · **Status:** Done 2026-11-30 - each bucket's
missed-call text and line; a neutral line for a number with no lead · **Deploy
note:** the code reads columns its migration adds - safe since B02, migrations
first; the settings row stays for the old code (As built).

## Build

- **Migration:**
  - `buckets.missed_call_text TEXT NOT NULL` - antibiotics' copied from
    `settings.message_missed_call`;
  - `buckets.missed_call_speech TEXT NOT NULL` - antibiotics' with
    `MISSED_CALL_SPEECH`'s words exactly;
  - the `message_missed_call` settings row deleted - a guard first: it stops unless
    the copy equals it (each fact in one place).
- `backend/src/db/lead-texts.ts`: `sendMissedCallText(leadId)` - the lead's current
  bucket's text (its newest conversation's flow's bucket).
- `backend/src/api/twilio-webhooks.ts` (an agent's call that went missed, and an
  incoming call nobody took) and `backend/src/integrations/twilio.ts`
  (`missedCallTwiml(speech)`): the caller's lead's bucket's line. An unknown caller -
  no lead - hears a neutral line with no brand, the words approved by Jeel in this
  ticket's PR, and gets no text, as today.
- `MISSED_CALL_SPEECH` removed from `core/calls.ts`.
- `backend/src/db/admin-config.ts`: the bucket's missed-call text.
- With one calling number per bucket (an open question to the client), the bucket
  would come from Twilio's `To` instead - not built here.

## Done when

- [x] `scripts/lead-texts-live-check.ts`: a lead in bucket B gets B's text; a lead with
      no conversation gets none; a blocked number gets none.
- [x] `scripts/missed-call-upgrade-check.ts` (B03): the copy equals the settings row;
      ~~the row gone~~ the row kept (As built); the migration stops when there is
      nothing to copy, or another bucket.
- [x] `src/api/__tests__/calls.test.ts`, `auto-call-webhooks.test.ts`: the bucket's
      line spoken; the neutral line for an unknown caller.

## Tests

As above.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("A missed call"), `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/ADMIN.md`, `docs/BUCKETS.md`.

## Not in this ticket

A calling number per bucket.

## As built

- **The settings row stays.** Phase 8 ships in one deploy (Jeel, 2026-11-30), and
  the code still running between `migrate` and `up` reads `message_missed_call`:
  deleted in 033, a missed call in those minutes would go untexted. Nothing reads it
  once the new code runs; B13, a deploy later, deletes it - stopping unless it still
  equals antibiotics' copy. So the guard here is that there is something to copy;
  "the copy differs" cannot happen in one statement.
- **033 stops on any bucket but antibiotics**: it would have no words, and none of
  antibiotics' is its own. None exists outside a check.
- **The lead's bucket** is its newest conversation's, by its flow
  (`leadBucketIdSql`, `db/buckets.ts`) - the text and the line read the same rule.
  A lead with no conversation is in no bucket: no text, the neutral line.
- **The line** (`missedCallSpeech`, `db/calls.ts`): by the lead on `/incoming`, by the
  call on `/incoming/after`, where only the call is known. Read failing, the caller
  hears the neutral line and it is logged, `call.missed_line_failed` - never Twilio's
  error.
- **The neutral line** (`NEUTRAL_MISSED_CALL_SPEECH`): "Thank you for calling. Our team
  member is not available right now. Goodbye." No brand, and no "will call you back":
  a number we hold no lead for is never called back - nothing records it but the log.
  For Jeel to approve, as the ticket says.
- **Admin > Configuration** shows the one bucket's text.
- **The log key** stays `message_missed_call`, so log searches keep working.
- **Checks that made a bucket by hand** now get one with its words: five through
  `seedBucket`, two inside a rolled-back transaction through `bucketInsertSql`
  (`scripts/seed.ts`).
- **Counts:** `lead-texts-live-check` 20 to 28; `admin-live-check` 93 to 95;
  `missed-call-upgrade-check` 11, new; the calls route test 71 to 73 and two of its
  assertions now on the exact line.
- **Seen failing first:** eight breaks, each failing a check - the text always
  antibiotics'; a lead's bucket its oldest conversation's; the line never found by
  the call; a known lead, or a ring that ran out, hearing the neutral line; a number
  with no lead hearing a bucket's; the line failing the call; Admin showing the
  settings row.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
