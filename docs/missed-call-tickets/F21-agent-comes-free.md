# F21 · An agent comes free: Seri puts them through

**Goal:** In `intake` mode, when an agent is free while Seri talks, she offers once
to put the caller through; a yes is rung; the one who takes it takes the call;
nobody taking it brings her back to carry on.

**Why:** Most callers want a person; Seri reads who is free before every turn
(`whoIsThere`, `backend/src/ai/relay-store.ts`). Planned with Jeel, 2026-12-26
(`MISSED-CALLS.md`, "What Seri does on a call to us", step 7). A call to us has no
hold line, so she offers only when someone is free, never when someone is only
"coming".

**Depends on:** F20 · **Size:** M · **Status:** To do · **Deploy note:** callers
talking to Seri are offered an agent when one is free.

## Build

- `backend/src/ai/policy.ts` `decide` in `intake`: `whoIsThere` free - the offer,
  once; yes - `transfer_to_agent`; the guard in `toHandoff`
  (`backend/src/ai/actions.ts`) as today.
- `backend/src/integrations/twilio.ts` `ringAgentTwiml` and `ringEveryoneTwiml`: an
  action URL given by the caller; the ring through `/incoming/claim`, so whoever
  takes it is set on the call (`takeIncomingCall`, `backend/src/db/calls.ts`) and
  `incomingEnd` (`backend/src/core/calls.ts`) sees a person took it.
- `backend/src/api/twilio-webhooks.ts` `/incoming/seri-after` with a transfer: the
  lead's own agent if free, else everyone free; the action back to Seri; nobody took
  it - `seriTwiml` again as her comeback (F10), where she says nobody could pick up
  and goes on to the time.
- An automated call in `intake` (a list customer's, F22; the next-day call, F27)
  transfers as her calls do (`planTransfer`, `transferTwiml`) and comes back the same
  way.

## Done when

- [ ] `ai/policy.test.ts`: someone free mid-intake - the offer, once; someone only
      coming - no offer; yes - the transfer; no - on with the intake.
- [ ] `api/__tests__/calls.test.ts`: the transfer's TwiML through the claim; nobody
      took it - her comeback; a third session refused.
- [ ] `backend/scripts/calls-live-check.ts`: taken - the agent on the call, answered;
      not taken - Seri back, her callback booked.

## Tests

The policy's unit tests; route tests; the live check for who ends up on the call.

## Docs to update in the same commit

- `docs/AI-AGENT.md` (the offer on a call to us), `docs/AUTO-CALL-TRANSFER.md`
  ("The transfer": from Seri on a call to us), `docs/INCOMING-CALLS.md`,
  `docs/AI-RELAY.md`, `docs/AUDIT.md`, `docs/TESTING.md`.

## Not in this ticket

Seri's own sales call's transfer (F23).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
