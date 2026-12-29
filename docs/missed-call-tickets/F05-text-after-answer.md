# F05 · The missed-call text after Twilio's answer

**Goal:** A caller whose call is missed hears the line at once: Twilio gets its
answer first, and the missed-call text is sent after.

**Why:** Found in the survey, 2026-12-26: `/incoming` (nobody to ring) and
`/incoming/after` wait for EZ Texting to send the text - up to its 30-second timeout
(`ezt-client.ts`) - before they answer Twilio. The caller hears silence meanwhile,
and a slow send past Twilio's own wait plays Twilio's error instead of our line.

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none.

## Build

- `backend/src/api/twilio-webhooks.ts`:
  - `/incoming`, the `missed` kind: `res.send(missedCallTwiml(...))` first, then
    `sendMissedCallText` - its failure logged, never thrown into the finished
    response;
  - `/incoming/after`: the line answered first, `recordEnd`'s text after.
- `/status` answers 204 with nothing to say, so its order does not matter.
- The send keeps its record as today (`sendAndRecord`); only the order changes.

## Done when

- [x] `api/__tests__/calls.test.ts`: with a text send that never finishes, `/incoming`
      and `/incoming/after` still answer with the line; a failing send still answers
      and is logged.
- [x] `backend/scripts/calls-live-check.ts`: the text still sent and recorded.

## Tests

Route tests with a stand-in send that hangs or fails; the live check that the text
still goes.

## Docs to update in the same commit

- `docs/INCOMING-CALLS.md` ("A missed call"): the line first, the text after.
- `docs/LOGGING.md` (the failure's event), `docs/TESTING.md`.

## Not in this ticket

Who gets the text (F02) and when it goes once Seri answers (F18-F20).

## As built

2026-12-26. As the ticket, with these differences:

- **`recordEnd` returns the lead to text** instead of texting it; each caller sends
  it after its answer through `textAfterAnswer` - `/status` after its 204 too, for one
  rule everywhere. `/auto/status` names no lead to text: an automated call is never
  one to us.
- **The log line is `call.missed_text_failed`**, an error: `sendMissedCallText`
  never throws today, so it guards against a change there.

Proved by:
- `api/__tests__/calls.test.ts` (91): a text that never finishes, and one that
  fails, at `/incoming` and `/incoming/after` - on the code before, the two that
  never finish time out: the caller waited on the text;
- `calls-live-check` (256): the text still handed on and recorded;
- the backend at 2,627, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
