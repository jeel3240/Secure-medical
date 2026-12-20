# C23 · The ring for a list customer

**Goal:** a rep's ring for a list customer reads **List · pressed 1** with the
customer's and the list's names; accepting claims nothing and opens the customer's
page; the note after the call saves there.

**Why:** `CALL-LISTS.md`, "What a list call shares with Seri's". Today the ring reads
a lead (`incomingLead`, `frontend/src/lib/calling.ts`), accepting claims it and opens
`/leads/:id` (`answer()`, `frontend/src/lib/incoming-call.ts`;
`layout/IncomingCall.tsx`), and the after-call note posts to the lead's notes
(survey, 2026-12-14).

**Depends on:** C14, C22 · **Size:** M · **Status:** Done 2026-12-16 - the ring seen in C28's walk · **Deploy note:** a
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

- [x] `frontend/src/lib/calling.test.ts`: a list ring parsed; a lead's unchanged.
- [x] `frontend/src/lib/caller-context.test.ts` and
      `frontend/src/lib/incoming-state.test.ts`: the list customer's line and kind.
- [x] A render test of `IncomingCall`: the card's line, facts and hint; Accept opens
      the customer's page and claims nothing; the after-call note posts to the
      customer.
- [x] Seen with a ring from the dev number's test call - in C28's walk, under As
      built.

## Tests

Frontend unit and render tests, and a look with a real ring.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("On the screen": the list ring), `docs/CALL-LISTS.md`.

## Not in this ticket

The status (C24).

## As built

2026-12-16. As the ticket, and:

- **The real ring, in C28's walk**: a 1 rang the browser as a list ring, and Accept
  opened the customer's page and claimed no lead - 23 s from the 1 to Accept.

- **The ring carries the call's id** (`callId`, `transferTwiml`, backend): no
  parameter gave it, and the page needs it as `?call=`. A lead's ring is
  unchanged, proved in `twilio.test.ts`.
- **The list customer rides on the caller, not the kind**: `Caller.list` - their
  id, their list and the call's id - read by `incomingLead` from `reason=list`;
  `RingKind` is unchanged, a list ring being a group ring and no lead's transfer.
  `incoming-state.test.ts` proves a list caller rings as a group, keeps the
  customer once answered, and clears quietly.
- **The card's facts are the list, the product and the tries with the result**,
  the last two read from the customer's page as it rings (`GET
  /api/list-customers/:id`, C22). With no first name it reads "List customer".
- **Accepting claims nothing**: `answer()` skips the claim for a list caller, and
  the card navigates to `/lists/customers/:id?call=<callId>`.
- **The note box is the customer's**: `CallBar`'s `who` takes `listCustomerId`,
  and `AfterCall` saves with `addListCustomerNote` (C22); a lead's note unchanged.
- **Seen in Chrome**, in the real app against a scratch database with a fake
  customer and calling off on its API - so the headless browser registered with
  no one: the ring put into the app's store exactly as `incomingLead` reads the
  parameters, the card shown, then the call answered and ended and its note saved
  through the real API - the note and `list_customer.note_added` on the customer.
  **The ring from a real call waits for C28's walk**: it needs a phone pressing 1
  on a list call, list calls on and the tunnel - Jeel's.

  | The ring | The note after the call |
  |---|---|
  | ![A list customer's ring](C23-screens/ring-card.png) | ![The note box](C23-screens/after-call.png) |

- **Proved:** `calling.test.ts` 2 more, `caller-context.test.ts` 1,
  `incoming-state.test.ts` 2, `IncomingCall.test.tsx` 6 - a lead's note still the
  lead's; `twilio.test.ts` the `callId`; every backend and frontend test, both
  lints and the build.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
