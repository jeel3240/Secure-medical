# C15 · Status and email

**Goal:** on the customer's page anyone signed in sets SMS, Email or Remove from
list, and confirms or corrects the email; Remove puts the number on the DNC list -
each change recorded with what it replaced.

**Why:** Jeel, 2026-12-14: the rep sets the status; the email confirmed or
corrected; the status only saved (`CALL-LISTS.md`, "The customer's page"). A number
that is not a lead can go on the DNC list today - `blockNumber`
(`backend/src/db/dnc.ts`) needs no lead (survey, 2026-12-14).

**Depends on:** C14 · **Size:** M · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/db/list-customers.ts` (new):
  - `setListStatus(id, status, by)` - the row locked; `status`, `status_by`,
    `status_at`; `list_customer.status_set` with `from` and `to`; for `remove`, in
    the same transaction, `blockNumber(client, phone, 'list_removed', by)` unless
    `isBlockedNow` - an already blocked number keeps its reason;
  - `checkEmail(id, { action: 'confirm' } | { action: 'change', email }, by)` -
    `email_corrected` (the file's `email` untouched, C01's trigger),
    `email_checked_by`, `email_checked_at`; `list_customer.email_checked` with
    `from` and `to`.
- `backend/src/api/list-customers.ts`: `POST /:id/status` - `remove` needs
  `confirmRemove: true`, else 400 `confirm_required` (the DNC outcome's pattern,
  `backend/src/api/lead-workspace.ts`); `POST /:id/email` - an email that is not one,
  400 `invalid_email`.
- `backend/src/db/dnc.ts`: `DNC_REASONS` gains `list_removed`;
  `frontend/src/pages/admin/DncPage.tsx`: its label, "Removed from a list".
- `frontend/src/pages/ListCustomerPage.tsx`: the three status buttons, Remove asking
  first (`ConfirmDialog`); the email with Correct and Change.
- `backend/src/core/activity.ts`: `list_customer.status_set`,
  `list_customer.email_checked`.

## Done when

- [ ] `backend/scripts/call-lists-live-check.ts`: each status change recorded with
      `from`; Remove's block and its record in one transaction; an already blocked
      number not blocked again; a corrected email beside the file's, which is
      unchanged.
- [ ] `backend/src/api/__tests__/list-customers.test.ts`: `confirm_required`,
      `invalid_email`, each good call.
- [ ] Frontend tests: the buttons, Remove's confirm, the email's two actions; the DNC
      page's new label.

## Tests

Live, route and frontend tests.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md` ("Blocking a number": Remove from list - its line that the
DNC outcome is the only way a number reaches the list by hand), `docs/ADMIN.md`
("DNC list": the reason, a row with no lead), `docs/SCHEMA.md` (`dnc_list`'s
reasons), `docs/AUDIT.md`, `docs/CALL-LISTS.md`.

## Not in this ticket

The results file (C16).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
