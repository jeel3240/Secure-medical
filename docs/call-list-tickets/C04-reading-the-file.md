# C04 · Reading the file

**Goal:** two pure functions read an uploaded CSV into rows, and a phone number as
written into E.164, naming every fault.

**Why:** `CALL-LISTS.md`, "The file": the columns matched by name, Phone the one value
a row needs, a US number or a bad number, at most 100,000 rows, a file that cannot
be read refused whole. No CSV code exists in the app, and no package for it
(survey, 2026-12-14); a small reader in `core/` keeps the rule testable and adds no
dependency.

**Depends on:** - · **Size:** S · **Status:** To do · **Deploy note:** none - nothing
calls it yet.

## Build

- `backend/src/core/call-list-file.ts` (new):
  - `readCustomerCsv(text): { rows: FileRow[] } | { error: FileError, line?: number }`
    - CSV as RFC 4180 writes it: quoted values, doubled quotes, commas and line
      breaks inside quotes, CRLF or LF, a byte-order mark, a blank last line;
    - the first line names the columns: `Customer ID`, `First Name`, `Email`,
      `Phone`, `Product`, matched with case and spaces ignored, in any order; other
      columns ignored;
    - each value trimmed; an empty value is null;
    - `FileError`: `not_csv` (a quote never closed), `empty`, `no_phone_column`,
      `no_first_name_column`, `too_many_rows` (over `MAX_LIST_ROWS`, 100,000),
      `value_too_long` (over 500 characters, with its line).
  - `readPhone(given): string | null` - digits only; 10 digits, or 11 starting with
    1; the area code and the exchange each start 2-9 (the North American plan);
    anything else null.
  - `FileRow`: `{ line, customerId, firstName, email, phoneGiven, phone, product }`.
- `backend/src/core/call-list-file.test.ts` (new).

## Done when

- [ ] Unit tests: every `FileError`, with its line where it has one; quotes,
      doubled quotes, a comma and a line break inside quotes; a BOM; CRLF; the
      columns in another order and in other cases; extra columns ignored; a row with
      no phone kept with `phone` null; `readPhone` on 10 and 11 digits, punctuation,
      too short, too long, an area code starting 0 or 1 - every number in the tests
      in the 555 range.
- [ ] A 100,000-row file reads in under two seconds (a unit test that builds it).

## Tests

Unit tests only: both functions are pure.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("The file": anything read differently).

## Not in this ticket

Storing the rows and setting them aside (C05).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
