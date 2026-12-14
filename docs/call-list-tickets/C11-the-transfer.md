# C11 · The transfer for a list customer

**Goal:** a list customer who pressed 1 is put through as a "yes" from Seri's call
is: everyone free rung, the hold line when nobody is, the first to accept connected -
with no lead claimed.

**Why:** Jeel, 2026-12-14: press 1 puts them through to a rep; every rep busy, the
hold line (`CALL-LISTS.md`, "What a list call shares with Seri's"). The rules are
pure and take no lead (`planTransfer`, `planNobodyTook`, `holdGoesOn` in
`backend/src/core/call-script.ts`); what reads a lead is `transferContext`,
`takeTransfer` (through `takeCallWithLead`, `backend/src/db/claims.ts`) and the
ring's parameters (survey, 2026-12-14).

**Depends on:** C02, C03 · **Size:** M · **Status:** To do · **Deploy note:** the
transfer's code is shared with Seri's: the e2e and the transfer's tests prove hers
unchanged.

## Build

- `backend/src/db/auto-calls.ts`:
  - `transferContext` returns the party - `{ kind: 'lead', lead, heldBy }` or
    `{ kind: 'list', customer: { id, firstName, phone, listId, listName }, heldBy:
    null }`;
  - `takeTransfer`: a list call - the call locked, `agent_id` written,
    `script_result` `transferred` if empty, the offer ended `taken`, and
    `call.transferred` with the list customer; no claim, nothing on `leads`;
  - `missTransfer` and the hold line's end: a list call's `transfer_missed` - no
    queue (C03), the try settled at the call's end (C10).
- `backend/src/db/call-script.ts`: `loadCallLines` (`LINES_SQL`) reads a list call's
  hold, busy and voice lines from its list's bucket.
- `backend/src/api/twilio-webhooks.ts`: `planListYes(callId)` - "Connecting you
  now", then `planTransfer` with `holder: null`; `/auto/claim`, `/auto/after`,
  `/auto/hold` and `/auto/offer` take a list call's party.
- `backend/src/integrations/twilio.ts`: `transferTwiml` gives a list customer's ring
  `listCustomerId`, `customerName`, `listName`, `ring=group` and `reason=list`, and
  no lead's parameters.
- `backend/src/db/presence.ts`: `TRANSFER_RINGING_SQL` counts a list call with key 1
  pressed, no agent and under way, as it counts Seri's `transfer_to_agent`.
- `backend/src/db/hold-offers.ts` and `backend/src/api/hold-watch.ts`: a held list
  customer offered to the next person free, as a held lead is.

## Done when

- [ ] `backend/src/api/__tests__/list-call-webhooks.test.ts` (new): a list "yes" rings
      everyone free with the list's parameters; nobody free and someone on a call -
      the hold line; nobody at all - the busy line; the claim takes the call and
      touches no lead.
- [ ] `backend/scripts/auto-calls-live-check.ts`: `takeTransfer` for a list call
      writes `call.transferred` with the list customer and no `lead.picked_up`;
      `transferContext` gives each kind.
- [ ] `backend/scripts/hold-offers-live-check.ts`: a held list customer is offered
      to the next person free and taken.
- [ ] `backend/scripts/presence-live-check.ts`: a list call ringing its transfer
      counts as ringing.
- [ ] `backend/src/api/__tests__/auto-call-webhooks.test.ts`: Seri's transfer
      unchanged.

## Tests

Route tests for the TwiML, live checks for what is written and counted.

## Docs to update in the same commit

`docs/AUTO-CALL-TRANSFER.md` ("The transfer", "The hold line": a list customer),
`docs/INCOMING-CALLS.md` ("A ring that goes to several people": the list's
parameters), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

The key that starts it (C10); the ring card and the customer's page (C14).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
