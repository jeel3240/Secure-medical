# C24 · Status, email and details

**Goal:** on the customer's page anyone signed in sets SMS, Email or Remove from
list, confirms the email, and saves new details - phone, email, mailing address;
Remove puts the number on the DNC list - each change recorded with what it
replaced.

**Why:** Jeel, 2026-12-14: the rep sets the status; the email confirmed or
corrected; the status only saved; the client's message asks for phone, email and
mailing address (`CALL-LISTS.md`, "The customer's page"). A number that is not a lead
can go on the DNC list today - `blockNumber` (`backend/src/db/dnc.ts`) needs no lead
(survey, 2026-12-14).

**Depends on:** C03, C22 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/db/list-customers.ts` (C22's):
  - `setListStatus(id, status, by)` - the row locked; `status`, `status_from`
    `rep`, `status_by`, `status_at`; `list_customer.status_set` with `from` and `to`
    and who or what set the old one; for `remove`, in the same transaction,
    `blockNumber(client, phone, 'list_removed', by)` naming the list customer (C04)
    unless `isBlockedNow` - an already blocked number keeps its reason;
  - `confirmEmail(id, by)` - `email_checked` (the email confirmed, C01),
    `email_checked_by`, `email_checked_at`; `list_customer.email_checked` with the
    email confirmed; a newer email shows as not confirmed, since the check names
    the email it was for;
  - `saveDetails(id, details, by)` - a details row, `source` `rep`, checked by
    `checkFormAnswers` (C18) with `contactBy` not asked;
    `list_customer.details_saved` with the details' id and what changed from the
    newest before.
- `backend/src/api/list-customers.ts`: `POST /:id/status` - `remove` needs
  `confirmRemove: true`, else 400 `confirm_required` (the DNC outcome's pattern,
  `backend/src/api/lead-workspace.ts`); `POST /:id/email/confirm`;
  `POST /:id/details` - 400 `invalid_details` with each field's fault.
- `backend/src/db/dnc.ts`: `DNC_REASONS` gains `list_removed`;
  `frontend/src/pages/admin/DncPage.tsx`: its label, "Removed from a list".
- `frontend/src/pages/ListCustomerPage.tsx`: the three status buttons, Remove asking
  first (`ConfirmDialog`); the email with Correct and Change - Change opens the
  details, the email first; the details card with Edit and Save. Opened from the
  ring (`?call=`, C23), the details card is open from the start, filled with the
  newest version and the cursor in the first box, so the rep types while the
  customer talks (Jeel, 2026-12-14); opened any other way, it shows with Edit.
- `backend/src/core/activity.ts`: `list_customer.status_set`,
  `list_customer.email_checked`, `list_customer.details_saved`.

## Done when

- [ ] `backend/scripts/call-lists-live-check.ts`: each status change recorded with
      `from`, a form's status replaced by a rep's; Remove's block and its record in
      one transaction, naming the list customer; an already blocked number not
      blocked again; a rep's details beside the form's, both kept; the file's email
      unchanged; a confirmed email no longer confirmed once a newer one is saved.
- [ ] `backend/src/api/__tests__/list-customers.test.ts`: `confirm_required`,
      `invalid_details`, each good call.
- [ ] Frontend tests: the buttons, Remove's confirm, Correct and Change, the details
      saved; the details open from the start with `?call=` and closed without it;
      the DNC page's new label.

## Tests

Live, route and frontend tests.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md` ("Blocking a number": Remove from list - its line that the
DNC outcome is the only way a number reaches the list by hand), `docs/ADMIN.md`
("DNC list": the reason, a row with no lead), `docs/SCHEMA.md` (`dnc_list`'s
reasons), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

The results file (C25).

## As built

*Empty until the ticket is done.* C22 left it: the customer's page - its Customer card shows the status with who or what set it and the email confirmed, its Details card every version, newest first (`ListCustomerPage.tsx`); `listCustomerPage` already reads `status_by`, `email_checked*`. C23 left it: Accept opens `/lists/customers/:id?call=<callId>`, the list call's own id - the page reads `?call=` to open the details.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
