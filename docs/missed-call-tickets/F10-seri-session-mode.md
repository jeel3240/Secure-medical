# F10 · Seri's session: why the call is hers, and her comeback

**Goal:** Each Seri session knows its mode - `sales` (her call today), `intake` (a
call nobody took), `call_back` (the next-day call) - and a call can hold a second
session, her comeback after a transfer nobody took, kept apart from her first: its
own start, end and record, its own turns on a reconnect.

**Why:** Her TwiML carries only the call's id (`seriTwiml`,
`backend/src/integrations/twilio.ts`); `startAiCall` takes a call once; on a
reconnect `resumeAiCall` and `recordedHandoff` read the call's last action turn, so
a comeback would replay the first part's transfer and ring again
(`afterSeriTwiml`, `backend/src/api/twilio-webhooks.ts`); `TRANSFER_RINGING_SQL`
(`backend/src/db/presence.ts`) would count a comeback as a transfer ringing.

**Depends on:** F09 · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none - a
call already in flight reconnects with no mode, which means `sales`.

## Build

- `backend/src/integrations/twilio.ts` `seriTwiml`: the mode as a `<Parameter>`
  beside the call's id, and the action URL it is given.
- `backend/src/ai/relay-messages.ts` (setup's parsing) and `backend/src/ai/relay.ts`:
  the mode read; none means `sales`; an unknown one refused.
- `backend/src/ai/relay-store.ts`:
  - `startAiCall`: a second start only as the comeback - `ai_back_at` set, after her
    first part ended, once (F07);
  - `endAiCall`: the comeback's end in `ai_back_ended_with`, with its own
    `ai_agent.ended`;
  - `resumeAiCall` and `recordedHandoff`: in a comeback, only the turns since it
    began.
- `backend/src/ai/brain.ts` `BrainSetup`: the mode.
- `backend/src/db/presence.ts` `TRANSFER_RINGING_SQL`: a comeback is not a transfer
  ringing.

## Done when

- [x] `ai/relay-messages.test.ts`, `ai/relay.test.ts`: each mode read; none - `sales`;
      unknown - refused.
- [x] `ai/resume.test.ts`: a comeback resumed with its own turns, never the first
      part's transfer.
- [x] `backend/scripts/ai-agent-live-check.ts`: a comeback started after a first
      part, refused before one and a second time; its end and `ai_agent.ended`
      recorded.
- [x] `backend/scripts/presence-live-check.ts`: a comeback leaves nobody "ringing".

## Tests

Unit tests for the setup and the resume; live checks for the start, the end and
presence.

## Docs to update in the same commit

- `docs/AI-RELAY.md` (the mode, two sessions on one call), `docs/AI-AGENT.md`,
  `docs/AUDIT.md` (`ai_agent.ended` for a comeback), `docs/TESTING.md`.

## Not in this ticket

What she says and does in each mode (F12, F14, F27); sending calls to her (F18,
F19, F22, F23, F26).

## As built

2026-12-26. As the ticket, with these differences:

- **The comeback is its own `<Parameter name="back">`**, and its own store call,
  `startComeback`, rather than a second `startAiCall`: setup says which, so the
  relay never guesses from the row.
- **No `mode` parameter is written for her own call**: none means `sales`, so the
  TwiML of her calls is as before and a call in flight at the deploy reconnects as
  it began.
- **`endAiCall` writes whichever part is going**: `ai_ended_with` for her first,
  `ai_back_ended_with` once she is back - each once.
- **`TRANSFER_RINGING_SQL`** leaves out a comeback, and also a list customer's 1
  that Seri has taken (`ai_started_at` set) - the same rule, ahead of F22.
- **The fallback section of `ai-agent-live-check`** clears the comeback's columns
  with the rest when it starts clean.

Proved by:
- `relay-messages.test.ts`: each mode, none, one nobody knows, the comeback;
  `relay.test.ts` (60): the mode to her brain, an unknown one refused, a comeback
  started as one; `twilio.test.ts` (36): the parameters and the action path;
- `ai-agent-live-check` (192): a comeback refused before and during her first part,
  started after it, refused twice and for another call; recorded; her first part's
  transfer never hers again; resumed with its own turns; ended in its own column,
  once;
- `presence-live-check` (75): a comeback rings nobody;
- every live check; the backend at 2,639, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
