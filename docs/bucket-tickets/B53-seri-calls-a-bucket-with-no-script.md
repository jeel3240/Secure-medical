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

**Depends on:** B34, B50 · **Size:** M · **Status:** To do · **Deploy note:** additive -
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

- [ ] `scripts/auto-dial-live-check.ts`: a bucket with its calls on, no script and Seri
      on - picked; Seri off - none.
- [ ] `scripts/auto-calls-live-check.ts`: `no_caller` refused under the lock, recorded;
      a script-less bucket's call placed with Seri on.
- [ ] `src/api/__tests__/auto-call-webhooks.test.ts`: `/auto/answer` to Seri with no
      script; her transfer with no script - ring, hold, busy in the bucket's lines and
      voice.
- [ ] `src/ai/relay.test.ts`: a call with no script starts.
- [ ] An upgrade check (B03): antibiotics' lines and voice copied word for word; the
      script's kept.
- [ ] `npm run e2e` passes - antibiotics' words unchanged; a script-less bucket's call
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

*Empty until the ticket is done.*

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
