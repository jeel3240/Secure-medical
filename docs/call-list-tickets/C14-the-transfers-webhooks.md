# C14 · The transfer's webhooks for a list customer

**Goal:** a list customer who pressed 1 is put through as a "yes" from Seri's call
is: everyone free rung with the customer's and the list's names, the hold line when
nobody is free, the busy line when nobody is there at all.

**Why:** `CALL-LISTS.md`, "What a list call shares with Seri's". The webhooks that
carry Seri's transfer - `/auto/claim`, `/auto/after`, `/auto/hold`, `/auto/offer` -
and `transferTwiml` build a lead's ring today.

**Depends on:** C13 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** shared with
Seri's transfer: its route tests and the e2e prove hers unchanged.

## Build

- `backend/src/api/twilio-webhooks.ts`: `planListYes(callId)` - "Connecting you
  now", then `planTransfer` with `holder: null`; when the plan ends the call,
  `listCallResult(callId, { result: 'transfer_missed' })` (C13). `/auto/claim`,
  `/auto/after`, `/auto/hold` and `/auto/offer` take a list call's party from
  `transferContext`.
- `backend/src/integrations/twilio.ts`: `transferTwiml` gives a list customer's ring
  `listCustomerId`, `customerName`, `listName`, `ring=group` and `reason=list`, and
  no lead's parameters.
- `backend/src/api/hold-watch.ts`: a held list customer offered as a held lead is.

## Done when

- [x] `backend/src/api/__tests__/list-call-webhooks.test.ts` (new): a list "yes"
      rings everyone free with the list's parameters; nobody free and someone on a
      call - the hold line; nobody at all - the busy line and `transfer_missed`; the
      claim takes the call and touches no lead; a request after a machine verdict
      does nothing.
- [x] `backend/src/api/__tests__/auto-call-webhooks.test.ts`: Seri's transfer
      unchanged.
- [x] `backend/src/api/hold-watch.test.ts`: a held list customer offered.

## Tests

Route tests for the TwiML and the routes.

## Docs to update in the same commit

`docs/AUTO-CALL-TRANSFER.md` ("The transfer", "The hold line": a list customer),
`docs/INCOMING-CALLS.md` ("A ring that goes to several people": the list's
parameters), `docs/CALL-LISTS.md`.

## Not in this ticket

The key that starts it (C15); the ring card (C23).

## As built

2026-12-15. As the ticket, but:

- **`planListYes` moves to C15**, with the key route that calls it: the compiler
  refuses an unused function, and nothing presses 1 before C15. C15's ticket says
  so.
- **The ring takes a party** - `transferTwiml`'s `party: RingParty` (a lead, or a
  list customer: id, first name, list) in place of `lead`; `ringTwiml`,
  `offerTwiml` and `planYes` pass `transferContext`'s party through. `/auto/after`,
  `/auto/hold` and `/auto/claim` needed no other change: none reads a lead beside
  the ring, and a list call is never rung to a holder first. `/auto/claim`'s log
  adds `listCustomerId`.
- **The hold watcher** deals in call ids only, so needed no change; its test
  proves a list customer's offer goes out in the database's order.
- **The route tests are in `auto-call-webhooks.test.ts`**, beside Seri's, sharing
  its mocks - a new file would have copied 140 lines of them.
- **Proved:** 6 new route tests (a held list customer's ring and its parameters,
  from the offer and from the hold music, the claim, back on hold, the busy line,
  nothing after the voicemail took the call), 2 ring tests (`twilio.test.ts`), the
  hold watcher's, and Seri's 136 route tests unchanged.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
