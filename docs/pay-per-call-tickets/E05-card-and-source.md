# E05 · The card and the source's words

**Goal:** The ring for a new pay-per-call caller says "New caller · Pay per call",
and the source reads "Pay per call" wherever it is shown.

**Why:** Jeel, 2026-12-22: the card says who it is before the agent picks up
(`INCOMING-CALLS.md`, Decisions); a caller has no name, and the source showed its raw
value (`pay_per_call`) on the queue and Admin > Leads.

**Depends on:** E04 · **Size:** S · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** none.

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

- [x] `frontend/src/lib/caller-context.test.ts`: new caller; called once - today's
      line.
- [x] `frontend/src/layout/IncomingCall.test.tsx` and `call-notification.test.ts`:
      the line and the notification.
- [x] The queue's, Admin > Leads' and the header's tests: "Pay per call" shown, the
      filter's value raw.
- [x] The timeline's test: the arrival's words.

## Tests

Page and unit tests - this is the screen's words.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("On the screen"), `docs/TIMELINE.md` ("System events"),
`docs/PAY-PER-CALL.md`, this ticket and the tracker's row.

## Not in this ticket

Name and email (E06).

## As built

2026-12-22. As the ticket, with these differences:

- **The desktop notification is unchanged.** Its title names the caller by number:
  "Incoming call · (602) 555-0147". It shows the moment the ring arrives, before
  the lead's details load, and the ring carries nothing that says "new". So the
  words "New caller · Pay per call" are on the card alone, which shows them as
  soon as the lead loads. Saying it in the notification would take a new
  parameter on the ring.
- **`sourceLabel` lives in `frontend/src/lib/source.ts`**, with
  `PAY_PER_CALL_SOURCE`, the backend's value repeated. The timeline and the card
  read the constant.
- **The timeline's line names the bucket** - "Called in · pay per call ·
  Antibiotics" - as "Arrived in Antibiotics" does.

Proved by:
- `frontend/src/lib/source.test.ts`;
- `caller-context.test.ts`: a new caller, then once called, today's line;
- `IncomingCall.test.tsx`: the card's line, by number;
- the queue's and Admin > Leads' page tests: the row and the select, the select
  asking, and the address keeping, the raw value;
- the timeline's test;
- the frontend's whole suite, lint and build.


Since E08 (2026-12-22): the card says "New caller", the source "Called in" (`called_in`, the constant `CALLED_IN_SOURCE` where `PAY_PER_CALL_SOURCE` was), the timeline "Called in · <bucket>" - one number cannot tell a pay-per-call caller from anyone else.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
