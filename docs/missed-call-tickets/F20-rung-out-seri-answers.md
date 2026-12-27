# F20 · Rung and nobody picked up: Seri answers

**Goal:** A call to us rung for 20 seconds with nobody picking up goes to Seri; the
agent it rang is let go of the call, recorded; a caller who hung up while it rang is
missed with no text - their next-day call comes instead (F25).

**Why:** Decided with Jeel on 2026-12-26 (`MISSED-CALLS.md`, "When Seri answers").
Today the agent leg's `/status` report ends the call through `recordEnd` before
anything else can - booking the agent's `missed_call` callback and texting the lead
(`backend/src/api/twilio-webhooks.ts`, `backend/src/db/calls.ts` `finishCall`);
`calls.agent_id` keeps the rung agent, so `ON_A_CALL_SQL`
(`backend/src/db/presence.ts`) counts them on a call, F06's switch-off skips them,
and the claim refuses anyone else (`takeCallWithLead`, `backend/src/db/claims.ts`).
`/incoming/after` never reads whether the caller is still there.

**Depends on:** F06, F19 · **Size:** M · **Status:** To do · **Deploy note:** from
this deploy a call to us nobody picks up goes to Seri.

## Build

- `backend/src/db/calls.ts` `startIncomingCall`: every ring - one agent or everyone free - also gets
  `seri_ready_at` when Seri could take the call (moved here from F19: marked alone, a ring that ran out
  would get the line with no text until this ticket hands it to her).
- `backend/src/api/twilio-webhooks.ts`:
  - `/status` for an agent's leg that did not complete on a call with
    `seri_ready_at`: the end left to `/incoming/after`;
  - `/incoming/after`, nobody took it: the caller gone (`CallStatus` completed) -
    the call ended `missed`, no text (F18); still there and Seri able (`seriCanTake`
    again) - `seriTwiml` in `intake`, the action `/incoming/seri-after`; Seri unable
    now - the line and today's end.
- `backend/src/db/calls.ts`: when Seri takes the call, `agent_id` cleared in the same
  statement, an activity row keeping whom it rang.
- F06's switch-off runs before the hand-over, so the agent who let it ring out is
  still switched off.

## Done when

- [ ] `api/__tests__/calls.test.ts`: a ring to one agent run out - Seri's TwiML, the
      agent switched off; a ring to everyone run out - the same; the caller gone -
      no Seri, no text; `/status` with `seri_ready_at` - nothing ended.
- [ ] `backend/scripts/calls-live-check.ts`: the rung agent let go and recorded, free
      again (`ON_A_CALL_SQL`); no `missed_call` callback; the caller gone - `missed`,
      no text.
- [ ] `npm run e2e`: a call rung with nobody picking up reaches Seri.

## Tests

Route tests for each ring and each end; the live check for the agent let go; the
e2e.

## Docs to update in the same commit

- `docs/INCOMING-CALLS.md` ("Who rings", "A missed call"), `docs/AUTO-CALL-TRANSFER.md`
  ("Who is free"), `docs/TWILIO.md`, `docs/AUDIT.md`, `docs/LOGGING.md`,
  `docs/TESTING.md`.

## Not in this ticket

A transfer when someone comes free (F21).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
