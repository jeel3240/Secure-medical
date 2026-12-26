# F19 · Nobody free: Seri answers a call to us

**Goal:** A call to us - a lead's, a new caller's, a list customer calling back -
with nobody to ring goes straight to Seri in `intake` mode when she can take it; when
she cannot, the caller gets today's line.

**Why:** The client's request, decided with Jeel on 2026-12-26 (`MISSED-CALLS.md`,
"When Seri answers"). Today `startIncomingCall` (`backend/src/db/calls.ts`) saves
such a call `missed` at once and `/incoming` plays `missedCallTwiml`.

**Depends on:** F02, F05, F14, F16, F17, F18 · **Size:** M · **Status:** To do ·
**Deploy note:** from this deploy Seri answers calls to us when nobody is free -
watch the first ones on the timeline.

## Build

- `backend/src/db/calls.ts` `startIncomingCall`: with nobody to ring, asks
  `seriCanTake` (F11) for the call's bucket inside its transaction; yes - the call
  left open, `seri_ready_at` set, a new kind (`seri`); no - `missed` at once, as
  today. Every ring also gets `seri_ready_at` when Seri could take it, for F20.
- `backend/src/api/twilio-webhooks.ts` `/incoming`: the `seri` kind -
  `seriTwiml` in `intake` with the action `/incoming/seri-after` (F18); `missed` and
  `list_missed` as today.
- `backend/scripts/end-to-end.ts`: the steps that expect the line on a missed call
  with antibiotics' calls on (steps 26 and 29b) now expect Seri - the relay stood
  in - and a step where she books a time and the lead is on the queue with it.

## Done when

- [ ] `api/__tests__/calls.test.ts`: nobody free - Seri's TwiML for a lead, a new
      caller and a list customer; Seri unable for each reason - the line.
- [ ] `backend/scripts/calls-live-check.ts`: the call left open with
      `seri_ready_at`; Seri unable - `missed` at once, the SMS lead texted, the new
      caller not.
- [ ] `npm run e2e`.

## Tests

Route tests for each caller and each reason she cannot; the live check for what is
written; the e2e for the whole call.

## Docs to update in the same commit

- `docs/INCOMING-CALLS.md` ("A missed call": Seri first), `docs/PAY-PER-CALL.md`
  ("Someone we do not know"), `docs/CALL-LISTS.md` ("A customer calling us back"),
  `docs/AI-AGENT.md` (calls to us), `docs/AI-RELAY.md`, `docs/AUDIT.md`,
  `docs/TESTING.md`, `docs/MISSED-CALLS.md` Status.

## Not in this ticket

A call rung with nobody picking up (F20). A hidden number (F24).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
