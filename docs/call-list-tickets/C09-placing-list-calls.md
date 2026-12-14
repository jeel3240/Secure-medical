# C09 · Placing list calls after Seri's

**Goal:** each look of the dialler places list calls with the room left after Seri's
leads, under the robot's traffic rules, each started under the customer's lock with
the DNC list and the leads checked again.

**Why:** Jeel, 2026-12-14: Seri's calls first, list calls after; only while reps
take calls, within the calling hours, at today's pace (`CALL-LISTS.md`, "When list
calls go"). Today `callsToPlace` (`backend/src/core/auto-dial.ts`) gives no room at
all unless Seri can call, so with her off a list would never be called.

**Depends on:** C03, C06, C08 · **Size:** M · **Status:** To do · **Deploy note:**
the dialler changes for Seri's leads too - the e2e and `auto-dial-live-check` prove
her calls unchanged; on production watch the first look after the deploy
(`auto_call.*` in the logs).

## Build

- `backend/src/core/auto-dial.ts`: `callsToPlace` gives the room the robot's rules
  allow - free people times `auto_call_calls_per_person`, less the calls under way;
  none on hold, with Twilio's reports silent, or Twilio refusing - whether Seri can
  call or not; Seri's leads take it only when she can.
- `backend/src/db/auto-dial.ts`: `dialRoom` - `calls_off` and `no_caller` become
  Seri's stops, not the room's; `listsCalling` - some list is `calling`.
- `backend/src/worker/auto-calls.ts`: `dialDueLeads` - inside `withDialLock`, after
  the leads' loop, unless it broke on `notPlaced` or `unconfirmed`: the room left
  goes to `listCustomersToCall`, each `stillDueListCustomer`, then placed;
  `finishDoneLists()` (C06) every look.
- `backend/src/db/list-calls.ts` (new): `startListCall(customerId)` - one
  transaction, the customer's row locked; refusals in order `not_found`,
  `list_not_calling`, `blocked` (the customer stopped `stopped_dnc`), `lead`
  (`stopped_lead`), `not_due`, `under_way`, `not_test_number`, each a `call.refused`
  with `reason`, `direction: 'automated'` and the list customer; otherwise the
  `calls` row with `list_customer_id` and `call.started`.
- `backend/src/worker/place-auto-call.ts`: `placeAutoCall` places a list call too -
  `placeAutomatedCall` with `automatedCallRequest`
  (`backend/src/integrations/twilio-calls.ts`) answering at `/auto/list-answer`;
  `linkAutomatedCall` and `failAutomatedCall` as for a lead's; a call never placed
  settles its try (C08: `not_placed` does not count).
- `backend/src/db/activity.ts` and the actions above: `call.started` and
  `call.refused` write the `list_customer_id` column.
- Log `auto_call.placed` and the stops with `listCustomerId` where it is a list call.

## Done when

- [ ] `backend/src/core/auto-dial.test.ts`: the room with Seri off; on hold, silent
      and refused still none.
- [ ] `backend/src/worker/auto-calls.test.ts`: due leads first, list calls the rest;
      Seri off - list calls get the whole room; a break on `notPlaced` places no
      list call; no list calling - nothing more read.
- [ ] `backend/scripts/auto-dial-live-check.ts`: `dialRoom` gives room with Seri off
      when a list is calling; Seri's stops as before for her leads.
- [ ] `backend/scripts/list-calls-live-check.ts` (new): each refusal of
      `startListCall` recorded, the stops written; the call row and `call.started`
      in one transaction; two starts at once - one call.
- [ ] `npm run e2e` passes unchanged: Seri's calls as before.

## Tests

Unit, worker, live and e2e: the dialler is shared.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Traffic": Seri's leads first, list calls after, and the stops
that are Seri's), `docs/LOGGING.md`, `docs/AUDIT.md` (`call.started` and
`call.refused` for a list customer), `docs/CALL-LISTS.md`.

## Not in this ticket

What the call says (C10); the transfer (C11).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
