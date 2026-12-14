# C14 · The ring and the customer's page

**Goal:** a rep's ring for a list customer reads **List · pressed 1** with the
customer's and the list's names; accepting opens the customer's page, which shows
the customer, every try with its recording, the history and the notes; the note
after the call saves there.

**Why:** `CALL-LISTS.md`, "What a list call shares with Seri's" and "The customer's
page". Today the ring reads a lead (`incomingLead`, `frontend/src/lib/calling.ts`),
accepting claims it and opens `/leads/:id` (`answer()`,
`frontend/src/lib/incoming-call.ts`; `layout/IncomingCall.tsx`), and the after-call
note posts to the lead's notes, which a list customer has none of (survey,
2026-12-14).

**Depends on:** C11, C13 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

- Frontend, the ring:
  - `frontend/src/lib/calling.ts`: `incomingLead` also reads `listCustomerId`,
    `customerName`, `listName`; `ringKind` knows `reason=list`;
  - `frontend/src/lib/incoming-state.ts`: `Caller` and `RingKind` gain the list
    customer;
  - `frontend/src/lib/incoming-call.ts`: `answer()` claims nothing for a list
    customer;
  - `frontend/src/lib/caller-context.ts`: "List · pressed 1";
  - `frontend/src/layout/IncomingCall.tsx`: `RingingCard`'s facts for a list
    customer - the list and the product - and its hint, "Accepting opens <name>'s
    page"; Accept opens `/lists/customers/:id`; `AfterCall` saves the note to the
    customer.
- Backend, `backend/src/api/list-customers.ts` (new), `listCustomersRouter(deps)`,
  every signed-in role:
  - `GET /api/list-customers/:id` - the customer, the list, every call with its
    result and recording, the notes, and the history from `activity_log` by
    `list_customer_id`;
  - `POST /api/list-customers/:id/notes` - the body checked as a lead's note is
    (`parseBody`, moved from `backend/src/api/lead-workspace.ts` to
    `backend/src/api/filters.ts` and shared), the note and `list_customer.note_added`
    in one statement (`activityInsertSql`).
- `frontend/src/pages/ListCustomerPage.tsx` (new), `/lists/customers/:id`; its notes
  card built as the lead page's (`frontend/src/pages/workspace/LeadNotes.tsx`).
- `backend/src/core/activity.ts`: `list_customer.note_added`.

## Done when

- [ ] Frontend tests: a list ring parsed; its card's line, facts and hint; Accept
      opens the customer's page and claims nothing; the after-call note posts to the
      customer; a lead's ring unchanged.
- [ ] `backend/src/api/__tests__/list-customers.test.ts` (new): the page's read, a
      note, a bad note 400, an unknown customer 404.
- [ ] `backend/scripts/call-lists-live-check.ts`: the note and its record in one
      statement; the history read back in order.
- [ ] Seen in Chrome with a ring from the dev number's test call.

## Tests

Frontend, route and live tests, and a look with a real ring.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("On the screen": the list ring), `docs/FRONTEND.md` (the
route), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

The status and the email (C15).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
