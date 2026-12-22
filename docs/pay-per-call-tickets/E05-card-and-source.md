# E05 · The card and the source's words

**Goal:** The ring for a new pay-per-call caller says "New caller · Pay per call",
and the source reads "Pay per call" wherever it is shown.

**Why:** Jeel, 2026-12-22: the card says who it is before the agent picks up
(`INCOMING-CALLS.md`, Decisions); a caller has no name, and the source showed its raw
value (`pay_per_call`) on the queue and Admin > Leads.

**Depends on:** E04 · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `frontend/src/lib/caller-context.ts` `callerContext`: a lead whose source is
  `pay_per_call` and whom we have never called - "New caller · Pay per call"; once
  called, the lines of today.
- `frontend/src/layout/IncomingCall.tsx`: the line in its place; the desktop
  notification's body says the same when there is no name.
- `sourceLabel`, out of `frontend/src/pages/workspace/LeadHeader.tsx` into a shared
  place, with `pay_per_call` - "Pay per call"; used by the lead header, the queue
  (`frontend/src/pages/QueuePage.tsx`) and Admin > Leads
  (`frontend/src/pages/admin/LeadsPage.tsx`) - the filter keeps the raw value.
- `frontend/src/components/Timeline.tsx`: the arrival as "Called in · pay per call".

## Done when

- [ ] `frontend/src/lib/caller-context.test.ts`: new caller; called once - today's
      line.
- [ ] `frontend/src/layout/IncomingCall.test.tsx` and `call-notification.test.ts`:
      the line and the notification.
- [ ] The queue's, Admin > Leads' and the header's tests: "Pay per call" shown, the
      filter's value raw.
- [ ] The timeline's test: the arrival's words.

## Tests

Page and unit tests - this is the screen's words.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("On the screen"), `docs/TIMELINE.md` ("System events"),
`docs/PAY-PER-CALL.md`, this ticket and the tracker's row.

## Not in this ticket

Name and email (E06).

## As built

*Empty until the ticket is done.*

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
