# C25 · The results download

**Goal:** `GET /api/call-lists/:id/results.csv` hands back the results file - every
row of the uploaded file in its order, phone numbers, the form's answers and the
newest details included - and records the download.

**Why:** Jeel, 2026-12-14: the results file holds every column, phone numbers
included - the word `ADMIN.md` asks for before a file of phone numbers reaches a
browser (`CALL-LISTS.md`, "The results").

**Depends on:** C18, C21, C24 · **Size:** S · **Status:** To do · **Deploy note:**
none.

## Build

- `backend/src/core/call-list-file.ts`: `writeResultsCsv(rows)` - the header, then
  one line a row; values quoted where they hold a comma, a quote or a line break;
  a value that is a phone - `+` and digits only - written as it is, so the
  client's phones stay clean; any other value starting `=`, `+`, `-` or `@`
  written with a leading `'`, so a spreadsheet does not run it as a formula.
- `backend/src/db/call-lists.ts`: `listResults(listId)` - in the file's order, the
  columns of `CALL-LISTS.md`, "The results": the file's values; the result, tries,
  the last call's date, the form sent and first filled; the status, set by (a
  rep's name, or "Form") and when; the newest details, from whom and when; who
  confirmed the email and when, only when `email_checked` is the newest email; On
  DNC now - the phone on `dnc_list` at the download, by a join, not a read per
  row. `list.downloaded` with `listId` and the rows.
- `backend/src/api/call-lists.ts`: `GET /:id/results.csv` - `text/csv`,
  `Content-Disposition: attachment` with the list's name.
- `frontend/src/pages/ListPage.tsx`: Download results.
- `backend/src/core/activity.ts`: `list.downloaded`.

## Done when

- [ ] `backend/src/core/call-list-file.test.ts`: quoting, a line break in a value,
      the formula guard, an E.164 phone written with its `+` and nothing before it.
- [ ] `backend/scripts/call-lists-live-check.ts`: the rows in the file's order, each
      result's word, a form's details and a rep's, the newest winning, the file's
      email beside them, a confirmation shown only for the newest email, On DNC
      now for a number blocked after the form's text, the download recorded.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: the headers and the body.
- [ ] The file opened in a spreadsheet (under As built).

## Tests

Unit, live and route tests, and the file opened once.

## Docs to update in the same commit

`docs/ADMIN.md` ("Not done": its export line - a list's results are downloaded, Jeel
said so), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

Its speed at 100,000 rows (C26).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
