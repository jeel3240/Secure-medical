# C22 · The customer's page

**Goal:** a list customer's page shows the customer, every try with its recording,
the form's text and every version of their details, the history and the notes, and
takes a new note.

**Why:** `CALL-LISTS.md`, "The customer's page". A list customer has no lead page
and no lead notes (survey, 2026-12-14).

**Depends on:** C03, C04, C21 · **Size:** M · **Status:** To do · **Deploy note:**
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

- [ ] `backend/src/api/__tests__/list-customers.test.ts` (new): the page's read -
      the text's body holding no code - a note, a bad note 400, an unknown
      customer 404, signed out 401.
- [ ] `backend/scripts/call-lists-live-check.ts`: the note and its record in one
      statement; the history and the details' versions read back in order.
- [ ] `frontend/src/pages/ListCustomerPage.test.tsx` (new): each part shown; a note
      saved; a link expired and one filled.
- [ ] Seen in Chrome.

## Tests

Route, live and frontend tests, a look in the browser.

## Docs to update in the same commit

`docs/FRONTEND.md` (the route), `docs/AUDIT.md` (`list_customer.note_added`),
`docs/CALL-LISTS.md`.

## Not in this ticket

The ring that opens it (C23); the status, the email and a rep's details (C24).

## As built

*Empty until the ticket is done.* C21 left it: a list's page whose customers' rows already open `/lists/customers/:id`; the words for a result and a status (`resultText`, `STATUS_LABEL`, `pages/lists/words.ts`).

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
