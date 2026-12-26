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

**Depends on:** - · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** production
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

- [x] `api/__tests__/calls.test.ts`: one agent rung out - switched off; the caller
      hung up first - not; a group ring - each one rung out off, the one who refused
      not; rings unreadable - nobody.
- [x] `backend/scripts/presence-live-check.ts`: the switch off with `missed_ring` and
      its record, against Postgres.
- [x] An upgrade check for the migration.
- [x] `backend/scripts/calls-live-check.ts`: a lead whose own agent is switched off
      rings everyone free, recorded; switched on - rung alone, as today.
- [x] `TakingCalls` test: the words.

## Tests

Route tests with Twilio's rings stood in; a live check of the switch and its record;
the upgrade check; the component's test. F20 runs these again with Seri taking the
call.

## Docs to update in the same commit

- `docs/AUTO-CALL-TRANSFER.md` ("Letting a transfer ring out turns it off"): a call to
  us too; `docs/INCOMING-CALLS.md` (the ring).
- `docs/SCHEMA.md`, `docs/AUDIT.md`, `docs/LOGGING.md`, `docs/FRONTEND.md`,
  `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

Who answers when nobody does - Seri (F18, F19).

## As built

2026-12-26. As the ticket, with these differences:

- **The owner's switch is read only with automated calls on** (`ringFree`): with them
  off the switch is not shown, so nobody could turn it on, and their own agent
  rings switch or not, as before.
- **Whoever accepts the ring to everyone takes the lead** from its owner
  (`takeCallWithLead`, `tookOverFrom` recorded) - the design's "the lead stays
  theirs" holds only while nobody accepts. `MISSED-CALLS.md` says so.
- **`call.incoming` names the owner switched off** - `ownerOff`.
- **Who let it ring out**: a ring to one agent is the call's `agent_id`
  (`incomingCallOf`, new); a ring to everyone is Twilio's child calls, through the
  transfer's own `latestRingByAgent` and `rangOut`. The caller still there is read
  from the parent call's `CallStatus`; a ring "completed" but not taken (an accept
  refused) switches nobody off.
- **`switchOffAfterMissedRing` takes the reason**, `missed_transfer` by default.
- **An old check changed with the rule**: `calls-live-check`'s "a lead someone holds
  still rings them alone, switch or not" now proves the opposite with automated
  calls on.
- **`FRONTEND.md` is unchanged**: the app bar's words are `AUTO-CALL-TRANSFER.md`'s.

Proved by:
- `api/__tests__/calls.test.ts` (97): one agent rung out, the caller gone, declined,
  a ring to everyone, an accept refused, Twilio unable - seen to fail on the code
  before;
- `calls-live-check` (260): the owner switched off - everyone free, recorded, the
  call naming nobody; switched on - rung alone; seen to fail on the code before;
- `presence-live-check` (74): `missed_ring` and its record;
- `missed-ring-upgrade-check` (8, new);
- `TakingCalls.test.tsx`, `taking-calls.test.ts`: "Missed a call";
- the backend at 2,633, the frontend at 739, lint, types, the build; every live
  check; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
