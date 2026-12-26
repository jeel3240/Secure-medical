# F24 · A hidden number: Seri asks for one

**Goal:** A call to us from a hidden or non-US number goes to Seri when nobody takes
it; she asks for the best number, reads it back digit by digit, and a US number
confirmed makes a lead with it - then the intake goes on as for a new caller.

**Why:** Jeel, 2026-12-26: a hidden number ("No Caller ID") leaves nothing to call
back, so Seri asks - only then. Today such a caller hears the neutral goodbye and no
call row is written (`startIncomingCall`, kind `unknown`).

**Depends on:** F20 · **Size:** M · **Status:** To do · **Deploy note:** a migration
that widens a check.

## Build

- Migration (next number): `calls_one_party` widened - a call to us may name nobody
  while Seri asks for a number; every other call still names one party.
- `backend/src/db/calls.ts` `startIncomingCall`, kind `unknown` (not a list call
  under way): a call row naming nobody and Seri in `intake`, the number to ask, when
  she can take it for the first bucket (as `newCallerBucket`); otherwise the neutral
  line, as today.
- `backend/src/ai/relay-store.ts` (`startAiCall`, `resumeAiCall`, `AiCall` with no
  phone), `backend/src/ai/answer.ts` (`seriGreeting`), `backend/src/db/buckets.ts`
  (`callPackKeySql`, `callCallsOnSql`) and `backend/src/ai/relay.ts` (no
  `leadTimeZone` without a phone): a call that names nobody.
- `backend/src/ai/policy.ts`: the number asked first, read back, confirmed
  (`save_detail callback_number`, F13).
- `backend/src/ai/relay-store.ts` `saveHeard`: a confirmed number that
  `callerCanBeLead` (`backend/src/core/new-caller.ts`) accepts - a lead made with
  it, as a new caller is (its arrival grants a call, F01), and the call names it,
  with an activity row, in one transaction; a number already a lead's or a list
  customer's - the call names them. Any other number - kept in what she heard only.

## Done when

- [ ] `api/__tests__/calls.test.ts`: a hidden number nobody took - Seri's TwiML.
- [ ] `ai/policy.test.ts`: the number asked, read back, denied and asked again.
- [ ] `backend/scripts/calls-live-check.ts`: a confirmed number - a lead made, the
      call names it and records it, no text permission; an existing lead's number -
      named; a non-US number - heard only.
- [ ] `backend/scripts/ai-agent-live-check.ts`: `startAiCall` on a call naming nobody.
- [ ] An upgrade check for the migration.

## Tests

Route and policy tests; live checks for the call, the lead it makes and the relay;
the upgrade check.

## Docs to update in the same commit

- `docs/PAY-PER-CALL.md` ("Who is calling": a hidden number), `docs/INCOMING-CALLS.md`,
  `docs/AI-RELAY.md`, `docs/SCHEMA.md`, `docs/AUDIT.md`, `docs/WORKFLOW.md`,
  `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

A next-day call to a number Seri heard but could not confirm: there is none.

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
