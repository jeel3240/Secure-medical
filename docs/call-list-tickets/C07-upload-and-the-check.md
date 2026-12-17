# C07 · Upload and the check

**Goal:** `POST /api/call-lists` takes a CSV file and stores the list as a draft with
every row, each one set aside or to call; `GET /api/call-lists` and
`GET /api/call-lists/:id` return the lists and one list's numbers.

**Why:** `CALL-LISTS.md`, "A list's life" steps 1 and 2, and "Set aside"; Jeel,
2026-12-14: anyone signed in uploads; every row kept (rule 7). The app's JSON body
limit is 100 kB (`backend/src/api/app.ts`), far below a 100,000-row file, so the
file comes as the raw body of its own route.

**Depends on:** C01, C06, C09 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:**
none - with `call_lists_on` off a list can be uploaded but never started (C08).

## Build

- `backend/src/api/call-lists.ts` - `callListsRouter(deps)`, made and mounted by C09
  at `/api/call-lists`, behind `requireAuth` and `requirePasswordChanged` - every
  role:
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

- [x] `backend/src/api/__tests__/call-lists.test.ts` (new): signed out 401; a file
      fault 400 with its code and line; an unknown bucket and a bad name 400; a good
      file 201 with the summary; over 20 MB 413.
- [x] `backend/scripts/call-lists-live-check.ts`: each reason set aside, in order (a
      number on the DNC list that is also a lead is `dnc`); a released DNC number
      called; a duplicate keeps the file's first row; another list counts only while
      `calling` or `paused`; every row stored with its line; `list.uploaded` in the
      same transaction - a failure part-way stores neither list nor record.
- [x] `backend/src/lib/log.test.ts`: `customerId` redacted.

## Tests

Route tests for the edges, the live check for the SQL, a unit test for the
redaction.

## Docs to update in the same commit

`docs/CALL-LISTS.md`, `docs/AUDIT.md` (`list.uploaded`), `docs/LOGGING.md`
(`call_list.uploaded`; `customerId` under "Redaction").

## Not in this ticket

Starting the list (C08); changing its lines (C09); the screen (C20).

## As built

2026-12-15. As the ticket, and:

- **The set-aside checks are joins, and the table is analysed first.** Timing a
  100,000-row upload found the ticket's per-row `EXISTS` ran for minutes: the rows
  were written in the same transaction, Postgres had no statistics for them, and
  planned every row against every other. A join by phone then stalled the same way
  on a second list. Now `createList` runs `ANALYZE list_customers` once the rows are
  in - inside the transaction, it counts its own new rows - and each check names the
  rows to set aside by id (`SET_ASIDE_SQL`); duplicates by a window over the list's
  rows. Three 100,000-row uploads took 1.2 s, 1.2 s and 2.3 s on a laptop, the last
  checked against a calling list of 100,000. C26 measures it properly.
- **`readCallListsOn`** (`db/call-script.ts`), which C08 named, is added here: `GET /`
  says whether list calls are on.
- **The 413** is the route's own: its text parser's "too large" answered as 413
  `too_large`, not the unhandled error it would otherwise become. A body of another
  type - JSON, say - is 400 `not_csv`.
- **`fileName`** is trimmed and cut to 255 characters; empty, none.
- **The summary** (`ListSummary`) gives `rows`, `toCall`, `results` (reached, form
  sent, form filled, not reached, stopped DNC, stopped lead), `setAside` by reason
  and `statuses`, with the bucket, who uploaded it and the three times.
- **Proved:** 20 route tests (11 new), the redaction test, `call-lists-live-check`
  121 - each reason in order, a released DNC number called, the file's first row
  kept, another list only while calling or paused, every row with its line,
  `list.uploaded`, and a failure part-way storing nothing.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
