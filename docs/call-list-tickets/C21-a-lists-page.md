# C21 · A list's page

**Goal:** a list's page shows its numbers, its buttons, its lines and its customers -
filtered by result or status and searched by name or Customer ID.

**Why:** `CALL-LISTS.md`, "The Lists page".

**Depends on:** C20 · **Size:** M · **Status:** Done 2026-12-16 - proved under As built · **Deploy note:** none.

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

- [x] `backend/scripts/call-lists-live-check.ts`: each filter, the search, the pages.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: `GET /:id/customers` and its 400.
- [x] `frontend/src/pages/ListPage.test.tsx` (new): the numbers, each button by
      state, a filter and a search sent, the lines saved.
- [x] Seen in Chrome.

## Tests

Live, route and frontend tests, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` (the route), `docs/CALL-LISTS.md`.

## Not in this ticket

The customer's page (C22); the download (C25); the speed of the customers' read at
100,000 (C26).

## As built

2026-12-16. As the ticket, and:

- **`listCustomers`** reads the count and the page in one statement, in the file's
  order (`list_customers_one_per_row`); null for no such list. `?result=` takes
  `to_call`, each result and each reason set aside - their names never clash, `dnc`
  set aside and `stopped_dnc` a result - and `?status=` the three statuses; either
  unknown, or given twice, is 400 (`invalid_result`, `invalid_status`), as every bad
  filter is. What is searched is taken as itself (`likeLiteral`).
- **The names moved to `core/`**: `LIST_RESULTS` (`core/list-tries.ts`, `ListResult`
  now from it), and `SET_ASIDE_REASONS`, `CUSTOMER_STATUSES`, `RESULT_FILTERS`,
  `CUSTOMERS_PAGE_SIZE` (`core/call-lists.ts`) - the route checks a filter without
  loading the database module. `db/call-lists.ts` passes `SET_ASIDE_REASONS` on.
- **Pause and Resume go at once; Start and Cancel list ask first** - not "each
  through `ConfirmDialog`" as the ticket said: the Lists page (C20) works so, and a
  list must stop the moment someone presses Pause. One copy of the moves for both
  pages: `pages/lists/useListMoves.tsx`.
- **The lines' fields are the upload's own** (`pages/lists/LinesFields.tsx`, with
  `linesRefusalText`), the upload changed to use them. The lines are read once and
  after a save, never polled, so an edit is never written over.
- **The view is in the address** (`lib/list-view.ts`: `?result=`, `?status=`, `?q=`,
  `?page=`), as on Admin > DNC list, so Back from a customer returns to the same
  view; a filter or a search goes back to page 1.
- **The Lists page's rows open the list**: the name a link, the row a click, its
  menu not.
- **A customer's row opens `/lists/customers/:id`**, the page C22 builds; until C22
  the address goes to the queue, as any unknown one does. Nothing is deployed before
  C29.
- **Seen in Chrome**, through the real API against a scratch database with a fake
  list of 120 customers in every result, status and reason set aside, signed in as a
  fake rep: the numbers, the three pages, Next, a Result and a status together (5 of
  120), a search by part of a Customer ID, a bogus filter refused 400 through the
  API, the lines' Edit with a refusal in words, and Pause at once. At phone width the
  page's own parts fit - the numbers two to a row, each line's name above its words;
  the app bar does not fit a phone, as on every page (C20).

  ![A list's page, its customers filtered](C21-screens/list.png)

  | The lines, edited | At phone width |
  |---|---|
  | ![The lines in Edit](C21-screens/lines-edit.png) | ![A list's page on a phone](C21-screens/list-phone.png) |

- **Proved:** `call-lists-live-check` 33 more (200): each Result filter, each status,
  both together, the search - case ignored, part of a name or a Customer ID, `%` and
  `_` taken as themselves, this list only - the pages of 120 and a page past the
  last; `call-lists.test.ts` 7 more (41); `ListPage.test.tsx` 26, new;
  `ListsPage.test.tsx` 1 more (20); every backend and frontend test, both lints, the
  build, every live check (51) and the images.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
