# C22 · The customer's page

**Goal:** a list customer's page shows the customer, every try with its recording,
the form's text and every version of their details, the history and the notes, and
takes a new note.

**Why:** `CALL-LISTS.md`, "The customer's page". A list customer has no lead page
and no lead notes (survey, 2026-12-14).

**Depends on:** C03, C04, C21 · **Size:** M · **Status:** Done 2026-12-16 - proved under As built · **Deploy note:**
none.

## Build

- `backend/src/api/list-customers.ts` (new), `listCustomersRouter(deps)`, mounted in
  `backend/src/api/app.ts` at `/api/list-customers`, every signed-in role:
  - `GET /:id` - the customer, the list, every call with its result and recording,
    the form's text - the code in its link replaced by `••••`, so no one signed in
    can open the customer's form - and its link's state (sent, filled, expired),
    every version of the details newest first, the notes, and the history from
    `activity_log` by `list_customer_id`;
  - `POST /:id/notes` - the body checked as a lead's note is (`parseBody`, moved
    from `backend/src/api/lead-workspace.ts` to `backend/src/api/filters.ts` and
    shared), the note and `list_customer.note_added` in one statement
    (`activityInsertWithCustomerSql`, C04).
- `backend/src/db/list-customers.ts` (new): `listCustomerPage(id)` and `addNote`.
- `frontend/src/api/call-lists.ts`: `getListCustomer`, `addListCustomerNote`.
- `frontend/src/pages/ListCustomerPage.tsx` (new), `/lists/customers/:id`: the
  customer, the tries, the form, the details' versions, the history; its notes card
  built as the lead page's (`frontend/src/pages/workspace/LeadNotes.tsx`).
- `backend/src/core/activity.ts`: `list_customer.note_added`.

## Done when

- [x] `backend/src/api/__tests__/list-customers.test.ts` (new): the page's read -
      the text's body holding no code - a note, a bad note 400, an unknown
      customer 404, signed out 401.
- [x] `backend/scripts/call-lists-live-check.ts`: the note and its record in one
      statement; the history and the details' versions read back in order.
- [x] `frontend/src/pages/ListCustomerPage.test.tsx` (new): each part shown; a note
      saved; a link expired and one filled.
- [x] Seen in Chrome.

## Tests

Route, live and frontend tests, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` (the route), `docs/AUDIT.md` (`list_customer.note_added`),
`docs/CALL-LISTS.md`.

## Not in this ticket

The ring that opens it (C23); the status, the email and a rep's details (C24).

## As built

2026-12-16. As the ticket, and:

- **The code is hidden in the statement** (`replace(t.body, lc.form_code, '••••')`,
  `HIDDEN_CODE`), so the form's code never reaches the route; the response holds it
  nowhere, checked in the live check and through the API in Chrome.
- **Calls Twilio never placed are left out** of the calls, as on a lead's timeline:
  no try, and nothing reached the customer. Their `call.ended` stays in the history.
- **The recording is its transcript**, as on a lead's page (`CallTranscript`): the
  app keeps no audio to play.
- **The history is in words** (`historyText`, `pages/lists/words.ts`), each record
  with who did it; a call in words is `listCallText` - the key and what came of
  it, else how it ended.
- **The notes read as a lead's**: `NotesList`, split out of `LeadNotes.tsx`, the
  lead's card unchanged; `parseBody` moved to `api/filters.ts`, the lead's routes
  using it from there.
- **Back returns where the page was opened from** - a list's page keeps its
  filters - or, opened directly, to the customer's list.
- **Read every 30 seconds**, as the lists are, and at once after a note.
- **Seen in Chrome**, through the real API against a scratch database with a fake
  customer: two calls - a machine, then a 2 with its transcript - the form's text,
  the form filled through `saveFormAnswers`, a rep's older details, two notes and
  the history; opened from the list's page filtered by Form filled, a note added and
  its record shown, Back to the same filtered list, and the code nowhere on the page
  or in the response. At phone width the cards stack in one column.

  | The page | At phone width |
  |---|---|
  | ![A list customer's page](C22-screens/customer.png) | ![A list customer's page on a phone](C22-screens/customer-phone.png) |

- **The images built one at a time**: `docker compose build api worker` together was
  killed for memory (`SIGKILL` in `tsc`) on this laptop's 2 GB Docker VM - twice -
  and took the running API down with it; `build api`, then `build worker`, pass.
- **Proved:** `call-lists-live-check` 17 more (217): every part read back in its
  order, the code hidden, the link sent, filled and expired, a rep's status and
  confirmed email with their name, the note and its record in one statement, no
  note kept when its record fails, nothing for no such customer;
  `list-customers.test.ts` 8, new; `ListCustomerPage.test.tsx` 15, new; every
  backend and frontend test, both lints, the build, every live check (51).

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
