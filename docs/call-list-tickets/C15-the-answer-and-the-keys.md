# C15 · The answer and the keys

**Goal:** an answered list call says the message and the ask and takes 1, or another
key, or nothing: 1 goes to the transfer, the rest hear the ask again and then the
goodbye.

**Why:** `CALL-LISTS.md`, "The call"; the client's message and Jeel, 2026-12-14: the
message, then press 1 to talk to someone now, press 2 for the form's text; no key to
stop the calls. The robot's speech script went with B54, so the keys-only call is
new; the old `/auto/gather` (`git show 1a44838^:backend/src/api/twilio-webhooks.ts`)
is its model for a `<Gather>` asked twice.

**Depends on:** C09, C12, C14 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** new
routes only, behind `AUTO_CALLS` as every `/auto/*` route.

## Build

- `backend/src/integrations/twilio.ts`: `listCallTwiml(lines, voice, ask)` - a
  one-second pause, then a `<Gather input="dtmf" numDigits="1" timeout="8"
  actionOnEmptyResult="true">` around the message and the ask (the second time, the
  ask alone), its action `/auto/list-key?call=&ask=`; `listEndTwiml(line, voice)` for
  the form-sent and the goodbye lines.
- `backend/src/api/twilio-webhooks.ts`:
  - `POST /auto/list-answer` - the call by `automatedCall(req)`, its customer, its
    list's lines filled (`fillLine`, `nextCallWords`) and its bucket's voice
    (`loadCallLines`, C13); nothing found or the database down - a quiet hang-up,
    never Twilio's "application error".
  - `POST /auto/list-key` - every branch writes through `listCallResult` (C13),
    which checks `takenByVerdict` in the same transaction, and does nothing once a
    machine verdict has the call:
    - `Digits` 1: `listCallResult(callId, { key: '1' })` - `key_pressed` and
      `pressed_at` - `list_call.pressed`, then the transfer (`planListYes` - made here,
      not in C14, which had no caller for it);
    - 2: until C17, as another key;
    - anything else or nothing: the ask again; after the second time the goodbye
      line, and `listCallResult(callId, { result: 'no_response' })`.
- `backend/src/core/activity.ts`: `list_call.pressed` (with the key).
- Log `list_call.key` with `callId` and the key.

## Done when

- [x] `backend/src/api/__tests__/list-call-webhooks.test.ts` (C14's): the answer's
      TwiML - the lines filled, `dtmf` only, 8 seconds; 1 hands to the transfer;
      another key asks again; nothing twice says the goodbye and saves
      `no_response`; a key after a machine verdict does nothing; an unknown call
      hangs up quietly.
- [x] `backend/scripts/list-calls-live-check.ts`: the key and its record in one
      transaction, naming the list customer; `actOnVerdict` run right after a "1"
      is written carries on - the key seen.
- [x] `backend/scripts/auto-calls-live-check.ts`: Seri's calls' answers unchanged.

## Tests

Route tests for the TwiML and the keys, live checks for what is written.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("The call's webhooks": the two list routes),
`docs/AUDIT.md` (`list_call.pressed`), `docs/LOGGING.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

A machine and the call's end (C16); press 2 (C17).

## As built

2026-12-15. As the ticket, and:

- **No `listEndTwiml`**: the goodbye goes through `endTwiml`, which already says a
  line in the call's voice and hangs up. `listCallTwiml` takes the filled message
  (none the second time) and ask, and `asking` - 1 or 2 - into the key's address.
- **"Connecting you now."** is `LIST_CONNECTING_LINE` (`core/list-lines.ts`): the
  step's words, not one of the list's lines.
- **`listCallSpeech`** (`db/list-calls.ts`) reads the call's customer and its list's
  words; the route fills them with `fillLine` and `nextCallWords`.
- **`list_call.pressed` is written by `listCallResult`**, in its transaction with
  the key - only when the key was kept now.
- **`actOnVerdict` sees a list call's key** (`calls.key_pressed`) as it sees a key
  Seri heard: a verdict after a 1 carries on.
- **A 1 already kept** - Twilio asking again - is not put through twice:
  `list_call.key_ignored`, a quiet hang-up.
- **The route tests are in `auto-call-webhooks.test.ts`**, as C14's are.
- **Proved:** 14 route tests (the answer's TwiML filled, keys only, 8 seconds; 1
  rung, held, or the busy line kept `transfer_missed`; another key and nothing ask
  again; nothing twice the goodbye kept `no_response`; nothing after the voicemail
  took the call; a 1 twice; an unknown call and the database down hang up quietly);
  `list-calls-live-check` 31 (the call's words, the key with its record, the verdict
  after a 1 carrying on); `auto-calls-live-check` 193, Seri's calls unchanged.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
