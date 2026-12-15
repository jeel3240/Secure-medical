# C21 · A list's page

**Goal:** a list's page shows its numbers, its buttons, its lines and its customers -
filtered by result or status and searched by name or Customer ID.

**Why:** `CALL-LISTS.md`, "The Lists page".

**Depends on:** C20 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/db/call-lists.ts`: `listCustomers(listId, { page, result, status, q })`
  - 50 a page (`parsePage`, `backend/src/api/filters.ts`); `result` one of the
  results, `to_call` or a reason set aside; `q` matching the first name or the
  Customer ID, case ignored.
- `backend/src/api/call-lists.ts`: `GET /:id/customers`, 400 on an unknown filter.
- `frontend/src/pages/ListPage.tsx` (new), `/lists/:id`: the summary's numbers;
  the moves its state allows - Start too, for a draft saved at upload
  (`MOVES_FROM`, `frontend/src/pages/lists/words.ts`, C20) - each through
  `ConfirmDialog`; the caller's name and the lines, read with `getListLines` and
  saved with `changeLines` (`frontend/src/api/call-lists.ts`, C20), with Edit; the customers - first name, Customer ID, phone
  (`formatPhone`, `frontend/src/lib/format.ts`), tries, result, status - each row opening the
  customer's page (C22); polled every 30 seconds.

## Done when

- [ ] `backend/scripts/call-lists-live-check.ts`: each filter, the search, the pages.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: `GET /:id/customers` and its 400.
- [ ] `frontend/src/pages/ListPage.test.tsx` (new): the numbers, each button by
      state, a filter and a search sent, the lines saved.
- [ ] Seen in Chrome.

## Tests

Live, route and frontend tests, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` (the route), `docs/CALL-LISTS.md`.

## Not in this ticket

The customer's page (C22); the download (C25); the speed of the customers' read at
100,000 (C26).

## As built

*Empty until the ticket is done.* C20 left it: `GET /api/call-lists/:id/lines`; the words for states, moves, results and line faults (`pages/lists/words.ts`); the Lists page's rows, whose names become links to this page.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
