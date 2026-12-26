# F03 · The SMS box shut without it

**Goal:** On the lead's page the SMS box is shut for a lead with no text permission
- a pay-per-call caller - with one short line saying why, and the route refuses the
send before anything is tried.

**Why:** F02 refuses such a text where it is sent; the agent should not type one to
be refused. Today the box is shut only for a number on the DNC list
(`frontend/src/pages/workspace/SmsCompose.tsx`).

**Depends on:** F02 · **Size:** S · **Status:** To do · **Deploy note:** agents see
the box shut on new callers' pages.

## Build

- `backend/src/db/lead-detail.ts` `getLeadDetail`: `flags.mayText`.
- `backend/src/api/lead-workspace.ts` `POST /:id/messages`: 409
  `no_text_permission` before anything is sent.
- `frontend/src/api/` (the lead's type) and
  `frontend/src/pages/workspace/SmsCompose.tsx`: no form when `mayText` is false -
  one short line in the style of the DNC line.

## Done when

- [ ] `api/__tests__/agent-sms.test.ts`: the send
      refused 409 for a lead with no text permission.
- [ ] `backend/scripts/lead-detail-live-check.ts`: `mayText` true for an SMS lead,
      false for a new caller.
- [ ] `frontend/src/pages/workspace/SmsCompose.test.tsx` (new): the box shut, the
      line shown.

## Tests

A route test, a live check for the flag, the component's test.

## Docs to update in the same commit

- `docs/AGENT-WORKSPACE.md` (the SMS box), `docs/PERMISSIONS.md`,
  `docs/FRONTEND.md`, `docs/TESTING.md`.

## Not in this ticket

The check itself (F02).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
