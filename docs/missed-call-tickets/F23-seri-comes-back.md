# F23 · Seri's own transfer nobody took: she comes back

**Goal:** When a lead says yes on Seri's call and nobody takes the transfer - the
ring run out or the hold over with nobody - Seri comes back on the line, says nobody
could pick up, and books a time; when she cannot, today's busy line.

**Why:** Planned with Jeel, 2026-12-26 - when nobody picks up, Seri takes over
instead of hanging up. Today the lead hears "All our agents are busy right now. An
agent will call you back shortly." and the call ends (`planNobodyTook`,
`backend/src/core/call-script.ts`); her session ended before the transfer.

**Depends on:** F21 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:** leads whose
yes nobody takes hear Seri again; on the dashboard some results move from
`transfer_missed` to `callback_booked`.

## Build

- `backend/src/api/twilio-webhooks.ts` `/auto/after` and `/auto/hold` (the hold
  over, `backend/src/api/hold-watch.ts`) for a lead's Seri call: where the plan ends
  in the busy line, `seriTwiml` in `intake` as her comeback (F10) when she can take
  it; `seri_ready_at` set; the hold ended on the call (F22's way).
- `backend/src/db/auto-calls.ts` `missTransfer` and `keepCallResult`: a time booked -
  `callback_booked`; none - `transfer_missed`, as today, so "Wants a call" still
  puts them first (`MISSED_YES_SQL`, `backend/src/db/lead-state.ts`).

## Done when

- [x] `api/__tests__/auto-call-webhooks.test.ts`: nobody took it - her comeback; the
      hold first while someone is on a call; the hold over - her comeback; Seri
      unable - the busy line.
- [x] `backend/scripts/auto-calls-live-check.ts`: a time booked - `callback_booked`
      and her callback; hung up - `transfer_missed`, first in the queue.

## Tests

Route tests; the live check for the result.

## Docs to update in the same commit

- `docs/AUTO-CALL-TRANSFER.md` ("The transfer", "The hold line"), `docs/AI-AGENT.md`,
  `docs/AI-RELAY.md` (two sessions on one call), `docs/DASHBOARD.md` (Seri's
  results), `docs/TESTING.md`.

## Not in this ticket

A transfer offered mid-intake (F21).

## As built

- **`seriComesBack`** (`db/auto-calls.ts`, new): a lead's automated call, her part
  ended with the transfer, not back yet, no result - `seriCanTake` for its bucket,
  then `seri_ready_at` (the hold over for it, F22's way) and `call.to_seri` with
  `via: 'transfer'`. Twilio asking again before her comeback starts gets the same
  answer, recorded once.
- **Where**: `/auto/after`'s `end` plan and `/auto/hold`'s busy line (shared with
  F22 as `nobodyTookYes`), and - beyond the ticket - `/auto/ai-after` when nobody is
  free or coming by the yes: the same yes nobody took, a moment sooner.
- **The result**: not in `missTransfer` - `settleAutomatedCall` gives
  `transfer_missed` to a call whose transfer nobody took (`ai_ended_with =
  'transfer_to_agent'`, no agent) when nothing was booked, so a lead gone before her
  comeback connected is `transfer_missed` too, not `hung_up` - found by the
  end-to-end script.
- **Her comeback checks no name again** - beyond the ticket, for F21's comeback as
  well: `startIntake` with `back` and `intakeGreeting`'s comeback ask the time when
  a name is held ("When would be a good time for someone to call you back?"); the
  brain is told it is a comeback (`BrainSetup.back`, from the relay).
- **The end-to-end script**'s step 12 now expects her back, Riley hanging up before
  she speaks, and `transfer_missed` at the call's end - first in the queue, as
  before.
- Log events `auto_call.seri_back`, `auto_call.seri_back_failed`.
- Checks: `auto-calls-live-check` 204, webhook tests 204, Seri's tests 929, e2e 290.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
