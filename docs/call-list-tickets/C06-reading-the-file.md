# C06 · Reading the file

**Goal:** two pure functions read an uploaded CSV into rows, and a phone number as
written into E.164, naming every fault.

**Why:** `CALL-LISTS.md`, "The file": the columns matched by name, Phone the one value
a row needs, a US number or a bad number, at most 100,000 rows, a file that cannot
be read refused whole. No CSV code exists in the app, and no package for it
(survey, 2026-12-14); a small reader in `core/` keeps the rule testable and adds no
dependency. US area codes only: the review of 2026-12-14 found a Caribbean number
that shares +1 is refused by Twilio with 21215, which is not among the refusals
that count against a number (`NUMBER_REFUSALS`, `backend/src/core/auto-dial.ts`) -
so each such call would pause the robot for 15 minutes.

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** none - nothing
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
    1; the area code and the exchange each start 2-9 (the North American plan); the
    area code not one of `NOT_US_AREA_CODES` - the Caribbean, Canadian and Pacific
    codes that share +1, listed from the plan's public table with its date in a
    comment; anything else null.
  - `FileRow`: `{ line, customerId, firstName, email, phoneGiven, phone, product }`.
- `backend/src/core/call-list-file.test.ts` (new).

## Done when

- [x] Unit tests: every `FileError`, with its line where it has one; quotes,
      doubled quotes, a comma and a line break inside quotes; a BOM; CRLF; the
      columns in another order and in other cases; extra columns ignored; a row with
      no phone kept with `phone` null; `readPhone` on 10 and 11 digits, punctuation,
      too short, too long, an area code starting 0 or 1, a Caribbean and a Canadian
      area code - every whole number in the tests in the 555 range.
- [x] A 100,000-row file reads in under two seconds (a unit test that builds it).

## Tests

Unit tests only: both functions are pure.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("The file": anything read differently).

## Not in this ticket

Storing the rows and setting them aside (C07).

## As built

2026-12-15, `backend/src/core/call-list-file.ts`. As the ticket, but:

- **`NOT_US_AREA_CODES`** is wider than "the Caribbean, Canadian and Pacific
  codes": also the Caribbean's US territories (Puerto Rico, the US Virgin
  Islands), Bermuda, Canada's reserved and planned codes, and toll-free and
  premium-rate codes - no one's own line. Read from the plan's table on Wikipedia
  on 2026-12-15, the date in the comment.
- **`readPhone`** also refuses a service code (`N11`) as an area code or exchange,
  an area code whose middle digit is 9 (kept for the plan's growth), letters, an
  extension, and a `+` anywhere but the front.
- **A line with no value** - blank, or commas only - is skipped, the rows after it
  keeping their own numbers; a quote inside an unquoted value, or text after a
  closing quote, is kept as written; a lone CR ends a line, as old Mac files do.
- **Lines:** a row's `line` counts records from 1 after the header, so a line
  break inside a quoted value does not move it; `not_csv` names the record the
  quote opened on, and none for the header.
- **Proved:** 52 unit tests; 100,000 rows read in under two seconds.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
