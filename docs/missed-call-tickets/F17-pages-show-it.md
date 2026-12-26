# F17 · What Seri heard, on the pages

**Goal:** On the lead's page and the list customer's page, a call Seri took shows
her part and what she heard - each detail, read back or not - beside the fields it
filled.

**Why:** A detail she heard that differs from one we hold is kept only in what she
heard (F15); the agent must see it to act on it. Her turns show today on a lead's
timeline only, for her own calls (`seriPart` in `backend/src/db/timeline.ts`,
`frontend/src/components/SeriConversation.tsx`).

**Depends on:** F15 · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/db/timeline.ts` `seriPart`: a call to us Seri was on, her comeback on
  a call, and what she heard on it.
- `frontend/src/components/SeriConversation.tsx`: "What Seri heard" - each detail,
  "read back" where confirmed.
- `backend/src/db/list-customers.ts` (the customer's calls) and
  `frontend/src/pages/ListCustomerPage.tsx`: the same for a list customer's call.

## Done when

- [ ] `backend/scripts/timeline-live-check.ts`: a call to us with Seri's part and
      what she heard; a comeback's turns after the transfer.
- [ ] `SeriConversation` and `ListCustomerPage` tests: the details shown; none - no
      section.

## Tests

A live check for the read; the components' tests.

## Docs to update in the same commit

- `docs/TIMELINE.md`, `docs/CALL-LISTS.md` ("The customer's page"),
  `docs/FRONTEND.md`, `docs/TESTING.md`.

## Not in this ticket

The queue and the card (F16).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
