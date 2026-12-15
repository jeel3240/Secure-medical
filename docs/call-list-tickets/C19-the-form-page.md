# C19 · The form page

**Goal:** a customer who opens their link on a phone sees "Please check your
details" with no name, the phone filled in, the email box empty under a partly hidden
hint, SMS or Email, Submit and a thank-you - or a plain page saying the link no
longer works.

**Why:** `CALL-LISTS.md`, "The form"; Jeel, 2026-12-14: the fields, the address not
needed, SMS or Email; Jeel, 2026-12-15: the email only as a hint, the box left to
type in, and no name. The form is the app's first page for someone who is not signed
in, and it is read on a phone.

**Depends on:** C18 · **Size:** M · **Status:** To do · **Deploy note:** a new route
outside sign-in; Caddy already serves `index.html` for any path but `/api` and
`/assets` (`caddy/Caddyfile`).

## Build

- `frontend/src/api/list-form.ts` (new): the types mirroring the backend
  (`FRONTEND.md`, "Types mirror the backend"); `getForm(code)`, `sendForm(code,
  answers)` - no session cookie needed.
- `frontend/src/pages/FormPage.tsx` (new), `/f/:code` in `frontend/src/App.tsx`,
  outside `RequireAuth` and `AppShell` - no menu, no header but the brand:
  - "Please check your details", with no name; Phone, Email, the address
    (street, apt, city, a state picker, ZIP) and "How would you like to hear from
    us?" with SMS and Email; Submit;
  - each field filled only from what the server sends; above an empty Email box,
    "We have {emailHint}" when there is a hint;
  - each field's fault under it, from the server's 400 and before sending (SMS with
    no phone, Email with no email);
  - after Submit, the thank-you, with "Change my answers" back to the form;
  - 404 and 410: "This link no longer works", nothing else; 409: "This link can't
    take more answers"; 429: "Please try again in a few minutes";
  - a `noindex` robots tag and a `no-referrer` referrer policy while the page is
    open - the fonts' server never sees the link - and the page's title.
- `frontend/src/styles/form-page.css` (new): token sizes only
  (`FRONTEND-STYLE.md`); one column, inputs at a size a phone does not zoom into.

## Done when

- [ ] `frontend/src/pages/FormPage.test.tsx` (new): the fields filled from the
      server; the Email box empty with the hint above it, and filled when the
      server sends a past answer; the two needs checked before sending; the
      server's faults shown under their fields; Submit posts and shows the
      thank-you; "Change my answers"; the 404, 409, 410 and 429 pages; no name
      anywhere on the page.
- [ ] The type-system test passes; the page seen in Chrome at phone width and on a
      real phone (screenshots under As built).

## Tests

Frontend unit and render tests, a look on a phone.

## Docs to update in the same commit

`docs/FRONTEND.md` ("The screens": the form, outside sign-in),
`docs/FRONTEND-STYLE.md` if a class becomes shared, `docs/CALL-LISTS.md`.

## Not in this ticket

The form's answers on the customer's page (C22) and in the results (C25).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
