# C25 · The results download

**Goal:** `GET /api/call-lists/:id/results.csv` hands back the results file - every
row of the uploaded file in its order, phone numbers, the form's answers and the
newest details included - and records the download.

**Why:** Jeel, 2026-12-14: the results file holds every column, phone numbers
included - the word `ADMIN.md` asks for before a file of phone numbers reaches a
browser (`CALL-LISTS.md`, "The results").

**Depends on:** C18, C21, C24 · **Size:** S · **Status:** Done 2026-12-16 - the file read in C28's walk; a spreadsheet app's look moved to C29 · **Deploy note:**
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

- [x] `backend/src/core/call-list-file.test.ts`: quoting, a line break in a value,
      the formula guard, an E.164 phone written with its `+` and nothing before it.
- [x] `backend/scripts/call-lists-live-check.ts`: the rows in the file's order, each
      result's word, a form's details and a rep's, the newest winning, the file's
      email beside them, a confirmation shown only for the newest email, On DNC
      now for a number blocked after the form's text, the download recorded.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: the headers and the body.
- [x] The file read - as text, in C28's walk; opened in a spreadsheet app with C29's
      first list, one of C29's Done when.

## Tests

Unit, live and route tests, and the file opened once.

## Docs to update in the same commit

`docs/ADMIN.md` ("Not done": its export line - a list's results are downloaded, Jeel
said so), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

Its speed at 100,000 rows (C26).

## As built

2026-12-16. As the ticket, and:

- **Downloaded in C28's walk** and read through with Jeel - six made-up rows, each as
  the file gave it; seen as text. A spreadsheet app opens the first real list's, in C29.

- **The columns are named** (`resultsHeader`): the file's own five first - Customer
  ID, First Name, Phone, Email, Product, as the upload reads them - then Result,
  Tries, Last Call, Form Sent, Form Filled, Status, Status Set By, Status Set At,
  Details Phone, Details Email, Street, Apt, City, State, ZIP, Details From,
  Details At, Email Confirmed By, Email Confirmed At, On DNC Now.
- **Dates in the calling time zone** (`auto_call_time_zone`), to the minute, the
  zone named in each date's header - "Last Call (America/Phoenix)": the client
  reads them as the hours the calls were made in.
- **A byte-order mark first and CRLF line ends**, so Excel reads the file as UTF-8 -
  an accent, or the `·` in a result - and RFC 4180 holds.
- **The download and its record in one transaction**; the read is in the file's
  order. `listResults` keeps its own transaction rather than `inTransaction`, which
  lives in `db/list-dial.ts` - a file that imports this one.
- **The file name** is `<list> results.csv`, plain in `filename` and as it is in
  `filename*` (RFC 6266), `'`, `(`, `)` and `*` encoded too; `Cache-Control:
  no-store`, as a file of phone numbers should be.
- **Download results** on a list's page, any state, is a plain link (`download`), so
  the browser fetches it with the session's cookie; the page's buttons now sit in a
  row under "Live".
- **One log event**, `call_list.downloaded`: ids and a count, never a value.
- **Not opened in a spreadsheet**: this laptop has none - no Excel, Numbers or
  LibreOffice. Instead the file was fetched through the app in Chrome, as the link
  fetches it, from a scratch list holding a formula, a name with a comma and
  quotes, a phone with spaces and a number on the DNC list, and read with a strict
  RFC 4180 reader: the mark first, every line CRLF, every row 25 columns, the
  formula and the spaced phone with their `'`, the name whole, On DNC Now right.
  **Opening it in Excel or Google Sheets is left to C28's walk**, with Jeel.

  ![Download results on a list's page](C25-screens/download-results.png)

- **Proved:** `call-list-file.test.ts` 6 more, `call-lists.test.ts` (core) 1,
  `call-lists.test.ts` (route) 4, `ListPage.test.tsx` 1; `call-lists-live-check` 12
  more (251); every backend and frontend test, both lints, the build, every live
  check (51).

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
