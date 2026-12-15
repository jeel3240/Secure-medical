# C07 · Upload and the check

**Goal:** `POST /api/call-lists` takes a CSV file and stores the list as a draft with
every row, each one set aside or to call; `GET /api/call-lists` and
`GET /api/call-lists/:id` return the lists and one list's numbers.

**Why:** `CALL-LISTS.md`, "A list's life" steps 1 and 2, and "Set aside"; Jeel,
2026-12-14: anyone signed in uploads; every row kept (rule 7). The app's JSON body
limit is 100 kB (`backend/src/api/app.ts`), far below a 100,000-row file, so the
file comes as the raw body of its own route.

**Depends on:** C01, C06, C09 · **Size:** M · **Status:** To do · **Deploy note:**
none - with `call_lists_on` off a list can be uploaded but never started (C08).

## Build

- `backend/src/api/call-lists.ts` (new), `callListsRouter(deps)`, mounted in
  `backend/src/api/app.ts` at `/api/call-lists`, behind `requireAuth` and
  `requirePasswordChanged` (`backend/src/api/auth/middleware.ts`) - every role:
  - `POST /` with its own `express.text({ type: ['text/csv', 'text/plain',
    'application/vnd.ms-excel'], limit: '20mb' })`; `name`, `bucket` (its key),
    `callerName` and `fileName` in the query. A name of 1 to 100 characters, else
    400 `invalid_name`; a caller's name of 1 to 50, else 400
    `invalid_caller_name`; an unknown bucket 400 `unknown_bucket`; a file fault
    400 with its `FileError` and line; over the limit 413. 201 with the list's
    summary.
  - `GET /` - every list, newest first, with its summary and whether list calls are
    on (`call_lists_on`); `GET /:id` - one.
- `backend/src/db/call-lists.ts` (new):
  - `createList({ name, bucketId, callerName, fileName, rows, by })` - one
    transaction: the list with `DEFAULT_LIST_LINES` (C09); the rows in chunks of
    5,000 through `unnest`, a row with no phone written with
    `set_aside = 'bad_number'` in the insert itself (`list_customers_phone_read`, C01); then the
    rest set aside, in `CALL-LISTS.md`'s order: a live `dnc_list` row; an earlier
    row of the file with the same phone; a lead with the phone; the phone waiting in
    a list that is `calling` or `paused` (a customer there not set aside and with no
    result). `list.uploaded` in the same transaction, with `listId`, `fileName`, the
    rows, the number to call and each reason's count.
  - `listSummary(listId)` and `lists()`: the state, who uploaded and when, and the
    counts - to call, reached, form sent, form filled, not reached, stopped, each
    reason set aside, each status.
- `backend/src/core/activity.ts`: `list.uploaded`.
- `backend/src/lib/log.ts`: `customerId` in `FORBIDDEN`.
- Log `call_list.uploaded` with `listId`, `rows` and `toCall` - never a value from
  the file.

## Done when

- [ ] `backend/src/api/__tests__/call-lists.test.ts` (new): signed out 401; a file
      fault 400 with its code and line; an unknown bucket and a bad name 400; a good
      file 201 with the summary; over 20 MB 413.
- [ ] `backend/scripts/call-lists-live-check.ts`: each reason set aside, in order (a
      number on the DNC list that is also a lead is `dnc`); a released DNC number
      called; a duplicate keeps the file's first row; another list counts only while
      `calling` or `paused`; every row stored with its line; `list.uploaded` in the
      same transaction - a failure part-way stores neither list nor record.
- [ ] `backend/src/lib/log.test.ts`: `customerId` redacted.

## Tests

Route tests for the edges, the live check for the SQL, a unit test for the
redaction.

## Docs to update in the same commit

`docs/CALL-LISTS.md`, `docs/AUDIT.md` (`list.uploaded`), `docs/LOGGING.md`
(`call_list.uploaded`; `customerId` under "Redaction").

## Not in this ticket

Starting the list (C08); changing its lines (C09); the screen (C20).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
