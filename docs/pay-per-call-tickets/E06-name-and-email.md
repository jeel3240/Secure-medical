# E06 · Name and email on the lead's page

**Goal:** The agent who holds a lead can type its first name, last name and email on
the lead's page; every change is kept.

**Why:** Jeel, 2026-12-22. Names come only from EZ Texting today, so a pay-per-call
lead would show only a number; no route writes a lead's name or email.

**Depends on:** - · **Size:** M · **Status:** To do · **Deploy note:** none.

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

- [ ] `backend/scripts/lead-detail-live-check.ts`: saved and recorded with from and
      to; nothing changed, nothing written; a lead not yours refused; the poller
      taking the phone again keeps the typed name.
- [ ] The route's tests: each refusal, the body read with care.
- [ ] `LeadHeader` tests: shown, edited, saved, refused, Cancel keeps nothing.

## Tests

A live check for the write and its record; route and page tests.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md` (the route, the header), `docs/AUDIT.md`
(`lead.details_saved`), `docs/PAY-PER-CALL.md`, this ticket and the tracker's row.

## Not in this ticket

Changing a lead's phone - the phone is who the lead is.

## As built

*Empty until the ticket is done.*

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
