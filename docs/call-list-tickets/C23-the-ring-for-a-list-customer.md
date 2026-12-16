# C23 · The ring for a list customer

**Goal:** a rep's ring for a list customer reads **List · pressed 1** with the
customer's and the list's names; accepting claims nothing and opens the customer's
page; the note after the call saves there.

**Why:** `CALL-LISTS.md`, "What a list call shares with Seri's". Today the ring reads
a lead (`incomingLead`, `frontend/src/lib/calling.ts`), accepting claims it and opens
`/leads/:id` (`answer()`, `frontend/src/lib/incoming-call.ts`;
`layout/IncomingCall.tsx`), and the after-call note posts to the lead's notes
(survey, 2026-12-14).

**Depends on:** C14, C22 · **Size:** M · **Status:** To do · **Deploy note:** a
lead's ring is unchanged, proved by its tests.

## Build

- `frontend/src/lib/calling.ts`: `incomingLead` also reads `listCustomerId`,
  `customerName`, `listName`; `ringKind` knows `reason=list`.
- `frontend/src/lib/incoming-state.ts`: `Caller` and `RingKind` gain the list
  customer.
- `frontend/src/lib/incoming-call.ts`: `answer()` claims nothing for a list
  customer.
- `frontend/src/lib/caller-context.ts`: "List · pressed 1".
- `frontend/src/layout/IncomingCall.tsx`: `RingingCard`'s facts for a list customer -
  the list and the product - and its hint, "Accepting opens <name>'s page"; Accept
  opens `/lists/customers/:id?call=<callId>` - the call's id tells the page it was
  opened from a live call (C24 opens the details for it); `AfterCall` saves the note
  to the customer (`addListCustomerNote`, C22).

## Done when

- [ ] `frontend/src/lib/calling.test.ts`: a list ring parsed; a lead's unchanged.
- [ ] `frontend/src/lib/caller-context.test.ts` and
      `frontend/src/lib/incoming-state.test.ts`: the list customer's line and kind.
- [ ] A render test of `IncomingCall`: the card's line, facts and hint; Accept opens
      the customer's page and claims nothing; the after-call note posts to the
      customer.
- [ ] Seen in Chrome with a ring from the dev number's test call.

## Tests

Frontend unit and render tests, and a look with a real ring.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("On the screen": the list ring), `docs/CALL-LISTS.md`.

## Not in this ticket

The status (C24).

## As built

*Empty until the ticket is done.* C22 left it: the page the ring opens, `/lists/customers/:id` (`ListCustomerPage.tsx`), and `addListCustomerNote` for the note box after the call.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
