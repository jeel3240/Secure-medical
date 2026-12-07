# B53 · Seri calls a bucket with no robot script

**Goal:** a bucket with no robot script is called when Seri is on, and every part of
her call - the greeting, a stop, the voicemail, the link, a transfer to a person, the
hold line, the busy line - works without one.

**Why:** Jeel, 2026-11-27: new buckets have no robot script; their calls are Seri's
(`BUCKETS.md`, "What follows the lead's bucket"). B50 moved the stop words and line,
the voicemail and the link onto the bucket. Found while building B50 (2026-11-30): a
call of hers still takes more from the script - `/auto/answer` and the relay refuse a
call without one, and her transfer runs on it: the hold line, next in line, place in
line, the busy line, the voice they are said in (`yesTwiml`, `planYes`, the hold and
ring routes in `backend/src/api/twilio-webhooks.ts`), and the offer the ring shows (the
script's first step, `transferContext`). So B34 calls a bucket only with a script, Seri
on or off, and "Seri on is enough" is this ticket's - moved here from B34 by way of B50.

**Depends on:** B34, B50 · **Size:** M · **Status:** Done 2026-11-30 - a bucket with no
script called when Seri is on; every line of her call the bucket's · **Deploy note:** additive -
the transfer's lines copied onto the bucket and kept on the script for the old code,
as B50 did; nothing changes for antibiotics, which has a script.

## Build

- **Migration:** the transfer's lines and the voice on `buckets` - `hold_body`,
  `hold_next_body`, `hold_place_body`, `busy_body`, `voice` - antibiotics' copied from
  its script, kept there for the old code (B13 drops them, as B50's four). So every
  line a call says outside its questions is its bucket's; the script keeps its
  questions, its replies and `no_response_body`.
- `CallLines` (`backend/src/core/call-script.ts`) gains them; the hold, ring, busy and
  voicemail TwiML read them (`holdNowTwiml`, `ringTwiml`, `endTwiml`, `voicemailTwiml`).
- `/auto/answer`: with Seri taking the call, no script needed; with her off, a call
  with none hangs up as today - never placed (B34).
- The relay (`backend/src/ai/relay.ts`): starts with no script - her stop line and
  words are the bucket's; her fallback with no script is B51's.
- A transfer from Seri with no script: the ring shows "Seri's call" for the offer
  (`transferContext`'s step null), the hold and busy lines the bucket's.
- The dialler: `CALLABLE_BUCKET_SQL` (`backend/src/db/auto-dial.ts`) - calls on, and a
  script **or Seri on** - for `leadsToCall` and `dialRoom`'s `scripted`; Seri's switch
  the one `settings.ai_agent` until B35, read with her key (`readAiAgentOn`) and passed
  in.
- `startAutomatedCall` under the lock: `no_script` becomes `no_caller` - no script and
  Seri off - recorded as `call.refused`; `auto_call.no_script` in the worker likewise.

## Done when

- [x] `scripts/auto-dial-live-check.ts`: a bucket with its calls on, no script and Seri
      on - picked; Seri off - none.
- [x] `scripts/auto-calls-live-check.ts`: `no_caller` refused under the lock, recorded;
      a script-less bucket's call placed with Seri on.
- [x] `src/api/__tests__/auto-call-webhooks.test.ts`: `/auto/answer` to Seri with no
      script; her transfer with no script - ring, hold, busy in the bucket's lines and
      voice.
- [x] `src/ai/relay.test.ts`: a call with no script starts.
- [x] An upgrade check (B03): antibiotics' lines and voice copied word for word; the
      script's kept.
- [x] `npm run e2e` passes - antibiotics' words unchanged; ~~a script-less bucket's call~~
      with B43.

## Tests

The live checks, the unit tests, the upgrade check, the e2e.

## Docs to update in the same commit

`docs/AUTO-CALLS.md`, `docs/AUTO-CALL-TRANSFER.md`, `docs/AI-AGENT.md`,
`docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/AUDIT.md` (`no_caller`), `docs/LOGGING.md`,
`docs/BUCKETS.md`.

## Not in this ticket

Seri failing during such a call (B51); her switch per bucket (B35).

## As built

- **Migration 036:** `buckets.voice`, `hold_body`, `hold_next_body`, `hold_place_body`
  (with `buckets_hold_place_says_place`, as 019's on the script) and `busy_body`, each
  bucket's copied from its active script; it stops if a bucket has none. The script's
  copy kept for the old code while 036 deploys; B13 drops it with 035's four.
- **`CallLines`** gains the five; `CallScript` keeps its questions, their replies and
  the no-response line. Every TwiML - the questions, the hold line, the ring's notice,
  the busy line, the voicemail - speaks from the lines (`lineVoice`); the core
  planners take `HoldLines`.
- **Built beyond the ticket: the ring's step from `transferContext`.** It now returns
  the yes step's heading with its id (`yesStep`), so the hold, offer and after routes
  need no script at all, and the voicemail route neither. Found on the way: the ring
  after the lead's own agent read the step from its address, whose parser refuses
  none - so Seri's transfer with no script would never have rung the others. It now
  reads `transferContext` too.
- **No step:** her transfer in a bucket with no script rings as "Transfer · said yes"
  - the screen's own wording for an empty heading, no frontend change - with no `step`
  in the end's address. The ticket's "Seri's call" was not needed.
- **`/auto/answer`:** the bucket's lines first (`auto_call.no_lines` without), then her
  greeting; with her off, the script (`auto_call.no_script` without).
- **The relay** reads `CallSettings.lines` only - no script at all; none,
  `ai_relay.no_lines` (was `ai_relay.no_script`).
- **Seri failing with no script** hangs up, logged `auto_call.no_script` - B51's to
  turn into a goodbye and a call back. Until then the gate keeps a second bucket's
  calls off production.
- **The dialler:** `callableBucketSql(seriOn)`; `DialRoom.callable` in place of
  `scripted`; the stop and the refusal `no_caller` in place of `no_script`. Seri's
  switch with her key (`DialDeps.seriOn`, `readAiAgentOn`) read once a look, and
  counted only while she is ready - switched off by the time `seriReady` asks, the
  buckets with a script alone. Passed to the room, the leads due, each lead asked
  again and the lock (`placeAutoCall`'s and `startAutomatedCall`'s `seriOn`);
  `dev-auto-call` reads it the same way.
- **A window, not closed:** the lock trusts the dialler's reading of Seri; switched off
  in the second between that and the lead answering, a call in a bucket with no script
  is hung up when answered. B35's confirm dialog says what switching her off does.
- **Counts:** jest 2030 to 2047; the webhook route test 141 to 154; the worker's 20 to
  23; `auto-dial-live-check` 100 to 104; `auto-calls-live-check` 162 to 165;
  `transfer-lines-upgrade-check` 11, new.
- **Seen failing first:** eighteen breaks, each failing a check - Seri on never
  counting in the dialler, or counting with no one to ask; the leads due, the room or
  the lock not told of her; her counted when switched off since; the call placed
  without her; the answer needing a script for her; the ring's heading not read; no
  step written as step 0; the ring after the holder forgetting the step; the place,
  busy line or voice not the bucket's; Admin's voice not the bucket's; 036 without its
  guard, copying from a script not active, or without the place check.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
