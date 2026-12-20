# C30 · The results' columns picked at download

**Goal:** Download results opens a window with every column of the results file,
ticked, and the file holds only the columns left ticked, in the file's own order.

**Why:** Jeel, 2026-12-20, after downloading the dummy list's results: "while
download i want 1 feature we can select the column and in excel only those exist".
The file has 25 columns; a client cleaning one field of their database wants a few.

**Depends on:** C25 · **Size:** S · **Status:** Done 2026-12-20 - proved under As
built · **Deploy note:** none - a download with no columns picked is the same file
as before.

## Build

- `backend/src/core/call-list-file.ts`: `RESULT_COLUMNS` - each column's key, header
  and whether it is a date, in the file's order; `ALL_RESULT_COLUMNS`;
  `readResultColumns(raw)` - keys separated by commas, in any order, each any number
  of times, given back in the file's order; null for a key that is no column, or
  none.
- `backend/src/db/call-lists.ts`: `resultsHeader(zone, columns)` built from
  `RESULT_COLUMNS`; `listResults(listId, by, columns)` - the same read, each row
  those columns alone; `list.downloaded` names them, `columns`, only when some were
  left out.
- `backend/src/api/call-lists.ts`: `GET /:id/results.csv?columns=` - none given,
  every column; a key that is no column, none, or the parameter twice, 400
  `invalid_columns` before anything is read (`resultColumnsOf`).
- `frontend/src/api/call-lists.ts`: `RESULT_COLUMNS`, the backend's mirrored;
  `resultsUrl(listId, columns)` - every column, the plain address.
- `frontend/src/pages/lists/words.ts`: `RESULT_COLUMN_GROUPS` - the groups of
  `CALL-LISTS.md`, "The results".
- `frontend/src/pages/lists/DownloadResults.tsx`: the window - a checkbox a column in
  its group, All, None, the count; Download a plain link with the columns, refused
  with none ticked; the ticks kept in the browser's storage for the next download,
  read with care.
- `frontend/src/pages/ListPage.tsx`: Download results opens the window.
- `frontend/src/styles/lists.css`: the window's columns.

## Done when

- [x] `backend/src/core/call-list-file.test.ts`: `readResultColumns` - the file's
      order, repeats once, every key, a key that is no column or none null; 25
      columns, each key once, six dates.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: the columns handed to
      `listResults` in the file's order; every column when none asked; a wrong key,
      none, a trailing comma alone or the parameter twice 400, nothing read.
- [x] `backend/scripts/call-lists-live-check.ts`: some columns - their headers, a
      date named with the zone, each row those values alone and the same as in the
      whole file, the download recorded with its columns; every column asked for by
      name, the whole file recorded as the whole file.
- [x] `frontend/src/pages/lists/DownloadResults.test.tsx`: every column ticked the
      first time, in its groups; one unticked, the address naming the rest; None
      then two, in the file's order; none ticked, no Download; Download keeps the
      ticks and closes; Cancel keeps nothing; what was kept read with care.
- [x] `frontend/src/pages/ListPage.test.tsx`: Download results opens the window, in
      every state.
- [x] The app run locally: a download through the API with four columns, and a
      wrong one refused.

## Tests

Unit, route, live and page tests, and the running app: the read and the record are
the database's, the window the browser's.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("The results", the routes, Status, Decisions, History),
`docs/AUDIT.md` (`list.downloaded`'s `columns`), this ticket and the tracker's row.

## Not in this ticket

Renaming or reordering columns; a column the file does not have today; a choice
kept on the server, per person - the browser's is enough for now.

## As built

2026-12-20. As the ticket. The defaults were ours, told to Jeel: every column
ticked the first time, the ticks kept in that browser, any list's. Proved: backend
2,554 tests, every live check - the lists' at 254 - the frontend's 693 tests and its
build, and a download of four columns through the running app - `Customer ID, Result, Last Call
(America/Phoenix), On DNC Now` - with `?columns=salary` refused 400. Seen
after, in the guide's screenshots: the window's Download - a link drawn as a button -
was underlined, as a browser draws a link; `.btn` now has no underline
(`controls.css`).

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
