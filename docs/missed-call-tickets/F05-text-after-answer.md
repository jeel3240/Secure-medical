# F05 · The missed-call text after Twilio's answer

**Goal:** A caller whose call is missed hears the line at once: Twilio gets its
answer first, and the missed-call text is sent after.

**Why:** Found in the survey, 2026-12-26: `/incoming` (nobody to ring) and
`/incoming/after` wait for EZ Texting to send the text - up to its 30-second timeout
(`ezt-client.ts`) - before they answer Twilio. The caller hears silence meanwhile,
and a slow send past Twilio's own wait plays Twilio's error instead of our line.

**Depends on:** - · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/api/twilio-webhooks.ts`:
  - `/incoming`, the `missed` kind: `res.send(missedCallTwiml(...))` first, then
    `sendMissedCallText` - its failure logged, never thrown into the finished
    response;
  - `/incoming/after`: the line answered first, `recordEnd`'s text after.
- `/status` answers 204 with nothing to say, so its order does not matter.
- The send keeps its record as today (`sendAndRecord`); only the order changes.

## Done when

- [ ] `api/__tests__/calls.test.ts`: with a text send that never finishes, `/incoming`
      and `/incoming/after` still answer with the line; a failing send still answers
      and is logged.
- [ ] `backend/scripts/calls-live-check.ts`: the text still sent and recorded.

## Tests

Route tests with a stand-in send that hangs or fails; the live check that the text
still goes.

## Docs to update in the same commit

- `docs/INCOMING-CALLS.md` ("A missed call"): the line first, the text after.
- `docs/LOGGING.md` (the failure's event), `docs/TESTING.md`.

## Not in this ticket

Who gets the text (F02) and when it goes once Seri answers (F18-F20).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
