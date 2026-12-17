# C19 · The form page

**Goal:** a customer who opens their link on a phone sees "Please check your
details" with no name, the phone filled in, the email box empty under a partly hidden
hint, SMS or Email, Submit and a thank-you - or a plain page saying the link no
longer works.

**Why:** `CALL-LISTS.md`, "The form"; Jeel, 2026-12-14: the fields, the address not
needed, SMS or Email; Jeel, 2026-12-15: the email only as a hint, the box left to
type in, and no name. The form is the app's first page for someone who is not signed
in, and it is read on a phone.

**Depends on:** C18 · **Size:** M · **Status:** Done 2026-12-16 - seen on a real phone in C28's walk, lines 2 and 9 · **Deploy note:** a new route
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

- [x] `frontend/src/pages/FormPage.test.tsx` (new): the fields filled from the
      server; the Email box empty with the hint above it, and filled when the
      server sends a past answer; the two needs checked before sending; the
      server's faults shown under their fields; Submit posts and shows the
      thank-you; "Change my answers"; the 404, 409, 410 and 429 pages; no name
      anywhere on the page.
- [x] The type-system test passes; the page seen in Chrome at phone width
      (screenshots under As built).
- [x] The page seen on a real phone - in C28's walk, which opens it from a real text
      (C28, lines 2 and 9).

## Tests

Frontend unit and render tests, a look on a phone.

## Docs to update in the same commit

`docs/FRONTEND.md` ("The screens": the form, outside sign-in),
`docs/FRONTEND-STYLE.md` if a class becomes shared, `docs/CALL-LISTS.md`.

## Not in this ticket

The form's answers on the customer's page (C22) and in the results (C25).

## As built

2026-12-15. As the ticket, and:

- **The name at the top is the client's** - Jeel, 2026-12-15, asked which: the
  list's bucket's brand, "eDrugstore", never the app's "SM Call Center". `GET
  /api/form/:code` gives it as `brand` (`brandOf`, `api/list-form.ts`), from the
  bucket's knowledge pack (`formFor` reads the bucket's `knowledge_key`); none for a
  bucket with no pack yet, and then no bar. A link that opens no form shows no name:
  an unknown code names no one.
- **A ZIP+4 shows with its dash** (`shownZip`): the server keeps 9 digits.
- **SMS and Email are two radio buttons**, not the segmented control, which always
  holds a value: nothing is chosen until the customer chooses.
- **A 429 while sending keeps the form**, the answers in it, with "Please try again in
  a few minutes."; at opening it is the page. Any other failure says so above the
  form; one at opening, "Something went wrong. Please try again later".
- **The first field at fault gets the focus**, from the page's check or the server's.
- **`noindex` and `no-referrer` are added while the page is open** and taken off
  after. The page's own fonts are asked for before the page runs, under the
  browser's default policy, which sends another site only the address's origin,
  never its path - so the code never leaves either way.
- **Seen at phone width** - 390 pixels, an iPhone's - in Chrome, against a scratch
  database with fake customers through the real API, a second one on port 3100,
  and Vite's proxy pointed at it; a submission sent the same way saved its version,
  the status, Form filled and its record:

  | As opened | Answered before | Past its month |
  |---|---|---|
  | ![The form as it opens](C19-screens/form-as-opened.png) | ![The form with a past answer](C19-screens/form-answered.png) | ![The link no longer works](C19-screens/link-no-longer-works.png) |

- **On a real phone: in C28's walk**, which opens the form from a real text; that
  needs a tunnel to the page (`FORM_PUBLIC_URL`).
- **Proved:** `FormPage.test.tsx` 20; the route tests' brand (`list-form.test.ts`,
  12); `call-lists-live-check` 167 with the pack's key; the type-system test; every
  frontend test, lint and the build.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
