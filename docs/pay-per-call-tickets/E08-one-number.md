# E08 · One number: anyone we do not know

**Goal:** Our one number answers anyone. A caller who is not a lead and not a
call-list customer, from a number we can call back, is made a lead in the first
bucket and rings every agent who is free. There is no setting.

**Why:** Jeel, 2026-12-22, after E06: "we are using same number ... if it is not
existing into any bucket and not into our db then ring all agent as simple
customer". Nothing in a call says where the caller saw the number, so a number of
its own (E01) was the only way to know a pay-per-call caller - and Jeel chose not
to use one.

**Depends on:** E04 · **Size:** M · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** none to set. The deploy turns it on: from then, a stranger ringing
(480) 470-8259 is made a lead.

## Build

- E01 undone: `TWILIO_PAY_PER_CALL_NUMBERS`, its reading
  (`backend/src/twilio-settings.ts`), `/incoming` reading `To`, `twilio:configure`'s
  and the health check's pay-per-call numbers, the compose files and `.env.example`,
  back as they were before E01.
- `backend/src/core/pay-per-call.ts` becomes `backend/src/core/new-caller.ts`:
  `CALLED_IN_SOURCE`, `callerCanBeLead`.
- `backend/src/db/calls.ts` `startIncomingCall`: no bucket key. A caller we hold no
  lead for, from a number we can call back, and who is no call-list customer
  (`newCallerBucket`), is made a lead in the first bucket. The rest is E04's.
- The source `called_in`, where `pay_per_call` was. The card says "New caller",
  the source "Called in", and the timeline "Called in · <bucket>"
  (`frontend/src/lib/source.ts`, `frontend/src/lib/caller-context.ts`,
  `frontend/src/components/Timeline.tsx`).

## Done when

- [x] `backend/src/core/new-caller.test.ts`: who can be made a lead.
- [x] `backend/scripts/calls-live-check.ts`:
      - a hidden number is not made a lead;
      - a call-list customer is not made a lead;
      - someone we do not know is made a lead in antibiotics, rung, taken, missed,
        asked again, two calls at once from one number, a blocked number;
      - a failure part-way, the bucket's flow switched off, leaves nothing.
- [x] `api/__tests__/calls.test.ts`: a new caller nobody took hears the bucket's
      line and is texted.
- [x] The e2e: a stranger on our number made a lead in antibiotics, taken by Maya;
      a second missed, texted antibiotics' text, first in the queue.
- [x] The frontend's tests: "New caller", "Called in", "Called in · Antibiotics".

## Tests

Live checks and the e2e, as E04; unit and page tests for the words.

## Docs to update in the same commit

- `docs/PAY-PER-CALL.md`, rewritten for one number: the old decisions moved to
  History.
- `docs/INCOMING-CALLS.md`, `docs/AUDIT.md`, `docs/ENVIRONMENT.md`,
  `docs/TWILIO-SETUP.md`, `docs/LOGGING.md`.
- `docs/SCHEMA.md`, `docs/STATE-MACHINE.md`, `docs/ADMIN-LEADS.md`, `docs/QUEUE.md`,
  `docs/TIMELINE.md`, `docs/TESTING.md`.
- `docs/DOCS.md` and `docs/README.md`'s rows.
- This tracker, E01's and E07's tickets.

## Not in this ticket

A call-list customer calling back - still the goodbye, E09 rings for them.

## As built

2026-12-22. As the ticket, with these notes:

- **E01's files came back as they were before E01**, and nothing since had changed
  them: the settings, `/incoming`, `twilio:configure`, the health check, the
  compose files, `.env.example`, `ENVIRONMENT.md`, `TWILIO-SETUP.md` and
  `LOGGING.md`. Each doc keeps E01's History line, with one for this ticket.
- **The bucket is the first by id, antibiotics.** A call-list customer is anyone
  with their number in a list, set aside or not.
- **The source's value changed, `pay_per_call` to `called_in`.** No server had a
  row with the old one: E04 was on `dev` only.
- **The frontend's suite once failed one Admin > Leads test**, B29's "two buckets",
  under load. It passes alone, on `dev` too, and in two full runs after: a flaky
  test, not this change.

Proved by:
- `calls-live-check` at 186 and `queue-live-check` at 153;
- the backend's tests and the frontend's 710;
- the rest of the gates, run before the merge.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
