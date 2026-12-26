# F18 · How a call to us with Seri on it ends

**Goal:** A call to us that Seri could take ends right however it ends - her part
over, the caller gone mid-call, or Twilio's report lost: saved `missed` (no person
took it) with her result, no missed-call text, no missed-call callback beside hers,
and counted in the dialler's room while she talks. Nothing sends a call to her yet.

**Why:** Today every end of a call to us texts a lead and books the rung agent's
callback: `/incoming/after` and `/status` through `recordEnd` and `finishCall`
(`backend/src/db/calls.ts`), and the left-open sweep (`closeFromTwilio`,
`backend/src/api/left-open.ts`). A call to us has no status callback of its own;
`keepCallResult` (`backend/src/db/auto-calls.ts`) does nothing without a lead.
Decided 2026-12-26: no text when Seri talked to them, nor when they hung up before a
time.

**Depends on:** F07, F11 · **Size:** M · **Status:** To do · **Deploy note:** none -
`seri_ready_at` is set from F19.

## Build

- `backend/src/api/twilio-webhooks.ts` `/incoming/seri-after` (new; under the same
  gate as `/auto/*`): her `<Connect>`'s action - the session over, by her ending or
  the caller hanging up. Her result kept; the call ended; a goodbye, or the transfer
  (F21).
- `backend/src/db/auto-calls.ts` `keepCallResult` (and `inCallLock`): a call to us's
  result - `callback_booked`, `hung_up`, `opted_out` - lead or list customer; a stop
  for a list customer carried out (`stopListCustomer`, `backend/src/db/list-dial.ts`)
  as for a lead.
- `backend/src/db/calls.ts` `finishCall`: on a call with `seri_ready_at` - no
  `missedLeadId` (no text) and no `missed_call` callback.
- `backend/src/api/left-open.ts` `closeFromTwilio`: such a call ended `missed`, her
  result kept, no text.
- `backend/src/db/auto-dial.ts` `dialRoom`: a call to us Seri is on counts as a call
  under way.

## Done when

- [ ] `api/__tests__/calls.test.ts`: `/incoming/seri-after` after each ending, and
      after the caller hung up - the call ended `missed`, her result kept, no text.
- [ ] `api/left-open.test.ts`: a call with `seri_ready_at` closed by the sweep - no
      text.
- [ ] `backend/scripts/calls-live-check.ts`: `finishCall` on such a call - no text,
      no `missed_call` callback; her result for a lead and a list customer; a list
      customer's stop carried out; the dial room counts her call.

## Tests

Route tests for the new route and the sweep; the live check for what is written.

## Docs to update in the same commit

- `docs/AI-RELAY.md` (how her session ends on a call to us), `docs/TWILIO.md`
  ("Calls whose end never came"), `docs/INCOMING-CALLS.md`, `docs/AUTO-CALLS.md`
  ("Traffic"), `docs/AUDIT.md`, `docs/LOGGING.md`, `docs/TESTING.md`; `SCHEMA.md`,
  `WORKFLOW.md` and `DEPLOY.md` if `script_result` is widened.

## Not in this ticket

Sending calls to her (F19, F20).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
