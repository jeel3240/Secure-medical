# F17 · What Seri heard, on the pages

**Goal:** On the lead's page and the list customer's page, a call Seri took shows
her part and what she heard - each detail, read back or not - beside the fields it
filled.

**Why:** A detail she heard that differs from one we hold is kept only in what she
heard (F15); the agent must see it to act on it. Her turns show today on a lead's
timeline only, for her own calls (`seriPart` in `backend/src/db/timeline.ts`,
`frontend/src/components/SeriConversation.tsx`).

**Depends on:** F15 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:** none.

## Build

- `backend/src/db/timeline.ts` `seriPart`: a call to us Seri was on, her comeback on
  a call, and what she heard on it.
- `frontend/src/components/SeriConversation.tsx`: "What Seri heard" - each detail,
  "read back" where confirmed.
- `backend/src/db/list-customers.ts` (the customer's calls) and
  `frontend/src/pages/ListCustomerPage.tsx`: the same for a list customer's call.

## Done when

- [x] `backend/scripts/timeline-live-check.ts`: a call to us with Seri's part and
      what she heard; a comeback's turns after the transfer.
- [x] `SeriConversation` and `ListCustomerPage` tests: the details shown; none - no
      section.

## Tests

A live check for the read; the components' tests.

## Docs to update in the same commit

- `docs/TIMELINE.md`, `docs/CALL-LISTS.md` ("The customer's page"),
  `docs/FRONTEND.md`, `docs/TESTING.md`.

## Not in this ticket

The queue and the card (F16).

## As built

- **One piece of code for both pages:** `backend/src/db/seri-part.ts` -
  `SERI_COLUMNS` and `SERI_JOINS` for a query over `calls c`, and `seriPart`, moved
  from `db/timeline.ts`. The timeline and `listCustomerPage` both use it; a list
  customer's call carries `seri` (null on a call she was not on).
- **Her comeback** is `back: { turns, ended }`, present only when she came back:
  the turns from `ai_back_at` on, ended from `ai_back_ended_with` - the same split
  `recordedHandoff` makes. On screen, "Nobody took it - back with Seri", then its
  lines and its end.
- **What she heard** is `heard`, present only when there is any: the newest row of
  each field, in the order heard, with `confirmed` and `saved`. "Beside the fields it
  filled" became `saved`: the lead's field set to that value on this call
  (`lead.details_saved` naming the call), or the list customer's version from this
  call holding it, case and spaces aside. It shows **open**, under the closed
  conversation: a differing detail is kept only there, and the agent must see it.
  Marks: "read back", "saved"; a hidden number's shown as a phone number.
- **Newest of each field, not every row:** a detail said again - spelled out,
  corrected - replaces the earlier one on screen; every row stays in the table.
- **The caller named:** `SeriConversation` takes `callerName` - the list customer's
  first name, else "Customer"; "Lead" on a lead's.
- Seri's part's types (`SeriTurn`, `SeriEnded`, `SeriHeard`, `SeriPart`) moved to
  `frontend/src/api/workspace.ts`: components import types from the api, not the
  other way.
- The lead timeline's summary line for a call to us she took stays as the call's
  outcome; how such a call is saved is F18's.
- Checks: `timeline-live-check` 52, `details-heard-live-check` 25;
  `SeriConversation.test.tsx` 24, `ListCustomerPage.test.tsx` 34.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
