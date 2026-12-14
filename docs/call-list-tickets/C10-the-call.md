# C10 · The call: the message and its keys

**Goal:** an answered list call says the message and the ask and takes 1, 9 or
nothing; a machine hears the voicemail; and every call's end settles the customer's
try.

**Why:** `CALL-LISTS.md`, "The call"; Jeel, 2026-12-14: the message then press 1,
press 9 to stop, a voicemail promising the next day's call, silence ending the call.
The robot's speech script went with B54, so the keys-only call is new; the old
`/auto/gather` (`git show 1a44838^:backend/src/api/twilio-webhooks.ts`) is its model
for a `<Gather>` asked twice.

**Depends on:** C07, C08, C09, C11 · **Size:** M · **Status:** To do · **Deploy
note:** new routes only, behind `AUTO_CALLS` as every `/auto/*` route.

## Build

- `backend/src/integrations/twilio.ts`: `listCallTwiml(lines, voice, ask)` - a
  one-second pause, then a `<Gather input="dtmf" numDigits="1" timeout="8"
  actionOnEmptyResult="true">` around the message and the ask (the second time, the
  ask alone), its action `/auto/list-key?call=&ask=`; `listEndTwiml(line, voice)` for
  the stop and the goodbye lines.
- `backend/src/api/twilio-webhooks.ts`:
  - `POST /auto/list-answer` - the call by `automatedCall(req)`, its customer, its
    list's lines filled (`fillLine`, `nextCallWords`) and its bucket's voice
    (`loadCallLines`, C11); nothing found or the database down - a quiet hang-up,
    never Twilio's "application error".
  - `POST /auto/list-key` - `Digits` 1: `key_pressed` and `pressed_at` written,
    `list_call.pressed`, then the transfer (`planListYes`, C11); 9: in one
    transaction `key_pressed`, `list_call.pressed` and `blockNumber(client, phone,
    'call_opt_out', null)` unless `isBlockedNow`, then the stop line; anything else
    or nothing: the ask again, and after the second time the goodbye line.
  - `/auto/amd` for a list call: `actOnVerdict` reads `pressed_at` as the key
    pressed, so a late machine verdict never cuts off a transfer; a machine hears the
    list's voicemail line - its last voicemail line on the last try - through
    `voicemailTwiml`.
  - `/auto/status`: `settleAutomatedCall` writes a list call's `script_result` -
    `voicemail_left`, `hung_up`, `unanswered`, `no_response` after the goodbye,
    `opted_out` after 9, `transferred` kept - then `settleListTry` (C08) in the same
    transaction.
- `backend/src/core/activity.ts`: `list_call.pressed` (with the key).
- Log `list_call.key` with `callId` and the key.

## Done when

- [ ] `backend/src/api/__tests__/list-call-webhooks.test.ts` (C11's): the answer's
      TwiML - the lines filled, `dtmf` only, 8 seconds; 1 hands to the transfer; 9
      blocks the number and says the stop line; nothing twice says the goodbye; a
      machine hears the voicemail, on the last try the last voicemail; a machine
      verdict after a 1 is ignored; an unknown call hangs up quietly.
- [ ] `backend/scripts/list-calls-live-check.ts`: 9's block and its record in one
      transaction, an already blocked number's reason kept; each end's
      `script_result` settles tries, result and next try; the fifth unanswered call
      is `not_reached`; `transferred` is `reached`.
- [ ] `backend/scripts/auto-calls-live-check.ts`: Seri's calls' answers unchanged.

## Tests

Route tests for the TwiML and the keys, live checks for what is written.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("The call's webhooks": the two list routes; "Voicemail"),
`docs/AGENT-WORKSPACE.md` ("Blocking a number": 9 on a list call),
`docs/AUDIT.md` (`list_call.pressed`), `docs/LOGGING.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

Ringing the reps (C11); the ring on screen (C14).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
