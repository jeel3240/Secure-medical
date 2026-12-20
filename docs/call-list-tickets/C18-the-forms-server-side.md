# C18 · The form's server side

**Goal:** `GET /api/form/:code` gives the form what it shows, and `POST
/api/form/:code` saves a customer's answers - with no sign-in, only with a live
link, every submission kept.

**Why:** Jeel, 2026-12-14: the phone filled in, the mailing address asked but not
needed, SMS or Email, no "remove me"; every submission kept; Jeel, 2026-12-15: the
email we hold only partly hidden and no name, since an old customer's number may
now be someone else's (`CALL-LISTS.md`, "The form"; rules 7 and 10). The routes are
the app's first a stranger can reach with no token but the link, so they are
limited per address as sign-in is (`backend/src/api/auth/routes.ts`,
`express-rate-limit`).

**Depends on:** C03, C17 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** a new
public route under `/api`, which Caddy already forwards.

## Build

- `backend/src/core/list-form.ts` (C17's):
  - `checkFormAnswers(raw)` - `contactBy` `sms` or `email`, needed; `phone` read by
    `readPhone` (C06), needed for `sms`; `email` an email up to 200 characters,
    needed for `email`; `street`, `apt`, `city` up to 200 characters; `state` one
    of `US_STATES` (new: the fifty and DC); `zip` 5 digits, or 5 and 4, given back
    as 5 or 9 digits with no dash (C03's check); every field trimmed, empty is none;
    the answers or each field's fault - never a fault the database finds first;
  - `maskEmail(email)` - the first character before the `@`, then `•••`, then `@`
    and the domain (`maria.k@gmail.com` gives `m•••@gmail.com`); none for none;
  - `FORM_MAX_SUBMISSIONS` - 20.
- `backend/src/db/list-form.ts` (new):
  - `formFor(code)` - `unknown`, `expired`, or the expiry and - never the name:
    - the answers last sent through this link (`source` `form`), in full, when
      there are any;
    - else the phone we called, and no email or address;
    - always `emailHint` - `maskEmail` of the newest version's email, else the
      file's. A rep's details and the file's email never leave the server in full
      (`CALL-LISTS.md`, "Why no name, and the email hidden");
  - `saveFormAnswers(code, answers)` - one transaction, the customer locked by
    `form_code`: `unknown` refused with nothing to record but the log; `expired` or
    `too_many` refused, and `list_customer.form_refused` written with `why`, naming
    the customer, so a late answer leaves its trace (`AUDIT.md`: a refusal is
    recorded); else
    the details row (`source` `form`), the status set to `contactBy` with
    `status_from` `form` - unless it is `remove`, which stands - the result
    `form_sent` becomes `form_filled`, and `list_customer.form_filled` with no actor,
    the details' id, `contactBy` and the status from and to.
- `backend/src/api/list-form.ts` (new), `listFormRouter(deps)`, mounted in
  `backend/src/api/app.ts` at `/api/form` before the 404, with no `requireAuth`:
  - a limiter per address - `FORM_WINDOW_MS` 15 minutes, `FORM_MAX_REQUESTS` 60,
    beside sign-in's `LOGIN_WINDOW_MS` - 429 `too_many_requests`; the address is the
    browser's, since the app trusts the one proxy (`app.set('trust proxy', 1)`,
    `backend/src/api/app.ts`);
  - a code not `isFormCode` is 404 before any query;
  - `GET /:code` - 200 with the form's values, 404 `link_not_valid`, 410
    `link_expired`;
  - `POST /:code`, JSON - 200; 400 `invalid_answers` with each field's fault; 404;
    410; 409 `too_many` past `FORM_MAX_SUBMISSIONS` - lasting, unlike the limiter's
    429, so the page says so.
- `backend/src/api/http.ts`: `loggablePath` hides the code in `/api/form/`, as it
  hides EZ Texting's token.
- `backend/src/core/activity.ts`: `list_customer.form_filled`,
  `list_customer.form_refused`.
- Log `list_form.saved` with `listCustomerId`; `list_form.refused` with the reason.

## Done when

- [x] `backend/src/core/list-form.test.ts`: `checkFormAnswers` - each field's fault,
      SMS with no phone, Email with no email, an address left out, a ZIP+4, a state
      in lower case, an email of 201 characters; `maskEmail` - a usual email, a
      one-letter name, none.
- [x] `backend/scripts/call-lists-live-check.ts`: `formFor` for a live, an expired
      and an unknown code; no first name, ever; before any submission, the phone
      we called, no email and the file's email only as a hint; after a rep's
      details, still no email or address in full, the hint from the rep's email;
      after a submission, that submission's answers in full;
      `saveFormAnswers` writes the details, the status and the result with its
      record in one transaction; a second submission adds a version and changes
      the status again; Remove stands; the 21st and a late one refused, each with
      its `list_customer.form_refused`.
- [x] `backend/src/api/__tests__/list-form.test.ts` (new): no session needed; a bad
      code 404 with no query; 410; 400 with the faults; 200; 409 on the 21st; the
      limiter's 429; the `GET` body never holds the first name, the file's email or
      a rep's details.
- [x] `backend/src/api/__tests__/http.test.ts`: the code hidden.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/AUDIT.md` (`list_customer.form_filled` and `list_customer.form_refused`, no
actor), `docs/LOGGING.md` (the two
events; the hidden path), `docs/AUTH.md` (the one route under `/api` but the
webhooks that needs no session, and why), `docs/CALL-LISTS.md`.

## Not in this ticket

The page (C19); a rep's details (C24).

## As built

2026-12-15. As the ticket, and:

- **The email hint is the newest version's that holds an email**, else the file's:
  a submission that leaves the email empty does not make the email we hold
  disappear.
- **`GET` says whether the link is `full`** - its 20 taken - so the page can say so
  before anyone types, not only after a 21st (`CALL-LISTS.md`, "After the month").
  It also gives `expiresAt`.
- **A field holding a control character is `invalid`**: Postgres refuses a NUL byte
  in a text, which would be a fault the database found first; a line break has no
  place in a single-line field. Lengths are counted as Postgres counts them - code
  points, not UTF-16 units.
- **`contactBy` is taken as sent**, `sms` or `email` in small letters: the page
  sends them; anything else is `invalid`.
- **The answers are checked before the link is read**: a late answer with a fault is
  a 400 until put right, then a 410 and its record.
- **The record's `status` and `result`, each `from` and `to`** - Remove kept shows
  `remove` to `remove`; Form filled again, `form_filled` to `form_filled`.
- **The database layer is loaded when first used**, as every router's is, so the app
  is built without a database and a test that mocks it gets the mock.
- **Logged in the route**: `list_form.refused` also for `invalid`, with the names of
  the fields at fault, never their values.
- **Proved:** `list-form.test.ts` 15 more (21 in all); the route tests 13
  (`api/__tests__/list-form.test.ts`, 12, and `http.test.ts`, 1); `call-lists-live-check`
  167, 25 new - among them two submissions at once with one left, one saved and the
  other the 21st, and a record refused by a trigger for the run taking the version,
  status and result back with it; every live check; the whole suite.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
