# E06 · Name and email on the lead's page

**Goal:** The agent who holds a lead can type its first name, last name and email on
the lead's page; every change is kept.

**Why:** Jeel, 2026-12-22. Names come only from EZ Texting today, so a pay-per-call
lead would show only a number; no route writes a lead's name or email.

**Depends on:** - · **Size:** M · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** none.

## Build

- `backend/src/core/activity.ts`: `lead.details_saved`.
- `backend/src/db/lead-detail.ts` (or a new file beside it) `saveLeadDetails`: the
  lead locked; nothing written when nothing changed; otherwise `leads` updated and
  `lead.details_saved` recorded with `changed: { field: { from, to } }`, in one
  transaction. Trimmed; empty is none; a name at most 100 characters; an email of
  the usual shape.
- `backend/src/api/lead-workspace.ts`: `POST /api/leads/:id/details` - the lead must
  be yours (`AGENT-WORKSPACE.md`, "Every write needs the lead to be yours"); 400
  `invalid_details` with the field.
- `frontend/src/api/workspace.ts`: the call.
- `frontend/src/pages/workspace/LeadHeader.tsx`: the email shown; Edit opens a small
  form - first name, last name, email - Save and Cancel; the save shows in place, no
  green box.
- The poller: proved never to overwrite them (`INSERT ... ON CONFLICT DO NOTHING`,
  `backend/src/db/take-in.ts`).

## Done when

- [x] `backend/scripts/lead-detail-live-check.ts`: saved and recorded with from and
      to; nothing changed, nothing written; a lead not yours refused; the poller
      taking the phone again keeps the typed name.
- [x] The route's tests: each refusal, the body read with care.
- [x] `LeadHeader` tests: shown, edited, saved, refused, Cancel keeps nothing.

## Tests

A live check for the write and its record; route and page tests.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md` (the route, the header), `docs/AUDIT.md`
(`lead.details_saved`), `docs/PAY-PER-CALL.md`, this ticket and the tracker's row.

## Not in this ticket

Changing a lead's phone - the phone is who the lead is.

## As built

2026-12-22. As the ticket, with these differences:

- **The rules are pure, in `backend/src/core/lead-details.ts`.** `checkLeadDetails`
  and `detailsChanged` are unit-tested. A field not sent is left as it is; sent
  empty, it is cleared.
- **`saveLeadDetails` is in `backend/src/db/lead-detail.ts`.** It writes the lead's
  row and `lead.details_saved` in one transaction, and nothing when nothing changed.
- **The route answers 400 `invalid_details` with `faults`**, the list customer's
  details' shape. The holding check comes first: a lead not yours is refused before
  its body is read.
- **On the screen** (`frontend/src/pages/workspace/LeadDetailsForm.tsx`):
  - Edit sits beside the name, for the agent holding the lead only.
  - The email is on the line under the name.
  - A save closes the form and the page reads the lead again, so the new name is
    the sign it saved. There is no green box.

Proved by:
- `lead-detail-live-check` at 47: saved and recorded from and to; nothing changed,
  nothing written; cleared, the old value kept; the poller keeps the typed name;
- the route's tests: each refusal, the holding check first;
- `LeadDetailsForm.test.tsx`: shown, edited, saved, refused under its box, Cancel
  keeps nothing;
- the rest of the gates, run before the merge.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
