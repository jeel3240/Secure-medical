# C18 · The form's server side

**Goal:** `GET /api/form/:code` gives the form what it shows, and `POST
/api/form/:code` saves a customer's answers - with no sign-in, only with a live
link, every submission kept.

**Why:** Jeel, 2026-12-14: phone and email filled in from what we have, the mailing
address asked but not needed, SMS or Email, no "remove me"; every submission kept
(`CALL-LISTS.md`, "The form"; rules 7 and 10). The routes are the app's first a
stranger can reach with no token but the link, so they are limited per address as
sign-in is (`backend/src/api/auth/routes.ts`, `express-rate-limit`).

**Depends on:** C03, C17 · **Size:** M · **Status:** To do · **Deploy note:** a new
public route under `/api`, which Caddy already forwards.

## Build

- `backend/src/core/list-form.ts` (C17's):
  - `checkFormAnswers(raw)` - `contactBy` `sms` or `email`, needed; `phone` read by
    `readPhone` (C06), needed for `sms`; `email` an email, needed for `email`;
    `street`, `apt`, `city` up to 200 characters; `state` one of `US_STATES` (the
    fifty and DC); `zip` 5 digits, or 5 and 4; every field trimmed, empty is none;
    the answers or each field's fault;
  - `FORM_MAX_SUBMISSIONS` - 20.
- `backend/src/db/list-form.ts` (new):
  - `formFor(code)` - `unknown`, `expired`, or the first name, and the newest
    details - else the file's email and the phone we called - with the expiry;
  - `saveFormAnswers(code, answers)` - one transaction, the customer locked by
    `form_code`: `unknown`, `expired` or `too_many` refused, recording nothing; else
    the details row (`source` `form`), the status set to `contactBy` with
    `status_from` `form` - unless it is `remove`, which stands - the result
    `form_sent` becomes `form_filled`, and `list_customer.form_filled` with no actor,
    the details' id, `contactBy` and the status from and to.
- `backend/src/api/list-form.ts` (new), `listFormRouter(deps)`, mounted in
  `backend/src/api/app.ts` at `/api/form` before the 404, with no `requireAuth`:
  - a limiter per address - `FORM_WINDOW_MS`, `FORM_MAX_REQUESTS` - 429
    `too_many_requests`;
  - a code not `isFormCode` is 404 before any query;
  - `GET /:code` - 200 with the form's values, 404 `link_not_valid`, 410
    `link_expired`;
  - `POST /:code`, JSON - 200; 400 `invalid_answers` with each field's fault; 404;
    410; 429 `too_many` past `FORM_MAX_SUBMISSIONS`.
- `backend/src/api/http.ts`: `loggablePath` hides the code in `/api/form/`, as it
  hides EZ Texting's token.
- `backend/src/core/activity.ts`: `list_customer.form_filled`.
- Log `list_form.saved` with `listCustomerId`; `list_form.refused` with the reason.

## Done when

- [ ] `backend/src/core/list-form.test.ts`: `checkFormAnswers` - each field's fault,
      SMS with no phone, Email with no email, an address left out, a ZIP+4, a state
      in lower case.
- [ ] `backend/scripts/call-lists-live-check.ts`: `formFor` for a live, an expired
      and an unknown code, filled from the file and then from the newest details;
      `saveFormAnswers` writes the details, the status and the result with its
      record in one transaction; a second submission adds a version and changes
      the status again; Remove stands; the 21st refused.
- [ ] `backend/src/api/__tests__/list-form.test.ts` (new): no session needed; a bad
      code 404 with no query; 410; 400 with the faults; 200; the limiter's 429.
- [ ] `backend/src/api/__tests__/http.test.ts`: the code hidden.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/AUDIT.md` (`list_customer.form_filled`, no actor), `docs/LOGGING.md` (the two
events; the hidden path), `docs/AUTH.md` (the one route under `/api` but the
webhooks that needs no session, and why), `docs/CALL-LISTS.md`.

## Not in this ticket

The page (C19); a rep's details (C24).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
