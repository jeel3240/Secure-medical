# F24 · A hidden number: Seri asks for one

**Goal:** A call to us from a hidden or non-US number goes to Seri when nobody takes
it; she asks for the best number, reads it back digit by digit, and a US number
confirmed makes a lead with it - then the intake goes on as for a new caller.

**Why:** Jeel, 2026-12-26: a hidden number ("No Caller ID") leaves nothing to call
back, so Seri asks - only then. Today such a caller hears the neutral goodbye and no
call row is written (`startIncomingCall`, kind `unknown`).

**Depends on:** F20 · **Size:** M · **Status:** Done 2026-12-27 · **Deploy note:** a migration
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

- [x] `api/__tests__/calls.test.ts`: a hidden number nobody took - Seri's TwiML.
- [x] `ai/policy.test.ts`: the number asked, read back, denied and asked again.
- [x] `backend/scripts/calls-live-check.ts`: a confirmed number - a lead made, the
      call names it and records it, no text permission; an existing lead's number -
      named; a non-US number - heard only.
- [x] `backend/scripts/ai-agent-live-check.ts`: `startAiCall` on a call naming nobody.
- [x] An upgrade check for the migration.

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

- **Migration 064** widens `calls_one_party` under the same name: one party, or
  none on an inbound call with `seri_ready_at`. `call-naming-nobody-upgrade-check`.
- **`startIncomingCall`**, nobody we know and a number we cannot call back:
  `seriCanTake` for the first bucket - yes, a call row naming nobody, `call.incoming`
  with `to: 'seri'` and the phone, kind `seri`; Twilio asking again, hers while not
  over; no - the log alone, as before. The caller is not rung first: a hidden
  number has no card to ring with (as before F24, nobody rang).
- **A call naming nobody** reaches her: `callBucketIdSql` falls back to the first
  bucket; `startAiCall`, `resumeAiCall` and `seriGreeting` accept an inbound call
  with no party; `PARTY_SQL` gives `''` for its phone (the zone unknown); the relay
  and the brain are told the number is needed (`numberNeeded`), so the greeting and
  `startIntake` open on it.
- **`nameHiddenCaller`** (`db/calls.ts`, new), from `saveHeard` on a confirmed
  `callback_number`: `readPhone`, then a lead with it, a list customer's (none with
  a call under way), or a lead made as a new caller is - `call.caller_named`. What
  she hears after it fills their record (F15) and `keepCallResult` books her
  callback for them.
- **The policy** needed no change: F12's intake asks the number first, reads it
  back and asks again on a no - its tests are this ticket's.
- Checks: `calls-live-check` 338, `ai-agent-live-check` 201,
  `call-naming-nobody-upgrade-check` 9, `calls.test.ts`.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
