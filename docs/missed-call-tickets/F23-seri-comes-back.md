# F23 · Seri's own transfer nobody took: she comes back

**Goal:** When a lead says yes on Seri's call and nobody takes the transfer - the
ring run out or the hold over with nobody - Seri comes back on the line, says nobody
could pick up, and books a time; when she cannot, today's busy line.

**Why:** Planned with Jeel, 2026-12-26 - when nobody picks up, Seri takes over
instead of hanging up. Today the lead hears "All our agents are busy right now. An
agent will call you back shortly." and the call ends (`planNobodyTook`,
`backend/src/core/call-script.ts`); her session ended before the transfer.

**Depends on:** F21 · **Size:** S · **Status:** To do · **Deploy note:** leads whose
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

- [ ] `api/__tests__/auto-call-webhooks.test.ts`: nobody took it - her comeback; the
      hold first while someone is on a call; the hold over - her comeback; Seri
      unable - the busy line.
- [ ] `backend/scripts/auto-calls-live-check.ts`: a time booked - `callback_booked`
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

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
