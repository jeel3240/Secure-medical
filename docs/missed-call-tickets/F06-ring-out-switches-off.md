# F06 · An agent who lets a call to us ring out is switched off

**Goal:** An agent whose browser rang for a call to us's full 20 seconds without
picking up has Taking calls turned off, recorded with its own reason and shown in
its own words; and a lead's own agent with Taking calls off is not rung alone - the
call rings everyone free - so no caller is kept ringing someone who is not there.

**Why:** Jeel, 2026-12-26: "we have case when agent is free but still not pick" -
yes to switching them off; and yes, a lead's own agent switched off is not rung
alone. Today only a transfer rung out switches anyone off
(`switchOffAfterMissedRing` in `backend/src/db/presence.ts`, from `/auto/after`),
with the reason `missed_transfer`; and a lead's own agent is rung alone "switch or
not" (`startIncomingCall`, `backend/src/db/calls.ts`).

**Depends on:** - · **Size:** M · **Status:** To do · **Deploy note:** production
agents start being switched off when they let a call to us ring out, and a lead
whose agent is switched off rings everyone free.

## Build

- Migration (next number): `users.taking_calls_why` gains `missed_ring` (017's
  check, line 23), and `calls.availability_changed`'s `why` the same.
- `backend/src/db/presence.ts` `switchOffAfterMissedRing`: takes the reason -
  `missed_transfer` or `missed_ring`.
- `backend/src/api/twilio-webhooks.ts` `/incoming/after`, nobody took it:
  - a ring to one agent (`ringAgentTwiml`) whose `DialCallStatus` is `no-answer`:
    that agent switched off;
  - a ring to everyone (`?ring=group`): the rings read with `incomingRings`
    (`backend/src/integrations/twilio-calls.ts`); each ring to `client:<identity>`
    that ran out switched off; one the caller hung up on, or one accepted, not;
  - rings unreadable (Twilio down): nobody switched off; logged.
- `frontend/src/layout/TakingCalls.tsx`: the words for `missed_ring` ("Missed a call
  · Taking calls off").
- `backend/src/db/calls.ts` `startIncomingCall` (its lead lookup): a lead's own
  agent is rung alone only while their Taking calls is on; switched off, the call
  rings everyone free as for a lead nobody owns - the lead stays theirs. The
  `call.incoming` record says why it rang everyone.

## Done when

- [ ] `api/__tests__/calls.test.ts`: one agent rung out - switched off; the caller
      hung up first - not; a group ring - each one rung out off, the one who refused
      not; rings unreadable - nobody.
- [ ] `backend/scripts/presence-live-check.ts`: the switch off with `missed_ring` and
      its record, against Postgres.
- [ ] An upgrade check for the migration.
- [ ] `backend/scripts/calls-live-check.ts`: a lead whose own agent is switched off
      rings everyone free, recorded; switched on - rung alone, as today.
- [ ] `TakingCalls` test: the words.

## Tests

Route tests with Twilio's rings stood in; a live check of the switch and its record;
the upgrade check; the component's test. F19 runs these again with Seri taking the
call.

## Docs to update in the same commit

- `docs/AUTO-CALL-TRANSFER.md` ("Letting a transfer ring out turns it off"): a call to
  us too; `docs/INCOMING-CALLS.md` (the ring).
- `docs/SCHEMA.md`, `docs/AUDIT.md`, `docs/LOGGING.md`, `docs/FRONTEND.md`,
  `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

Who answers when nobody does - Seri (F18, F19).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
