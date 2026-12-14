# C16 · The results download

**Goal:** `GET /api/call-lists/:id/results.csv` hands back the results file - every
row of the uploaded file in its order, phone numbers included - and records the
download.

**Why:** Jeel, 2026-12-14: the results file holds every column, phone numbers
included - the word `ADMIN.md` asks for before a file of phone numbers reaches a
browser (`CALL-LISTS.md`, "The results").

**Depends on:** C13, C15 · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/core/call-list-file.ts`: `writeResultsCsv(rows)` - the header, then
  one line a row; values quoted where they hold a comma, a quote or a line break;
  a value starting `=`, `+`, `-` or `@` written with a leading `'`, so a
  spreadsheet does not run it as a formula.
- `backend/src/db/call-lists.ts`: `listResults(listId)` - in the file's order:
  Customer ID, First Name, Phone as given, Email from the file, Email as corrected,
  Product, Result, Status, Tries, the last call's date, who set the status and when;
  `list.downloaded` with `listId` and the rows.
- `backend/src/api/call-lists.ts`: `GET /:id/results.csv` - `text/csv`,
  `Content-Disposition: attachment` with the list's name.
- `frontend/src/pages/ListPage.tsx`: Download results.
- `backend/src/core/activity.ts`: `list.downloaded`.

## Done when

- [ ] `backend/src/core/call-list-file.test.ts`: quoting, a line break in a value,
      the formula guard.
- [ ] `backend/scripts/call-lists-live-check.ts`: the rows in the file's order, each
      result's word, the corrected email beside the file's, the download recorded.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: the headers and the body.
- [ ] The file opened in a spreadsheet (under As built).

## Tests

Unit, live and route tests, and the file opened once.

## Docs to update in the same commit

`docs/ADMIN.md` ("Not done": its export line - a list's results are downloaded, Jeel
said so), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

Its speed at 100,000 rows (C17).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
