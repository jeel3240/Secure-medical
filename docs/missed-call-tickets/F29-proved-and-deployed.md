# F29 · Proved on the dev number, and the deploy

**Goal:** Every path of the phase is walked on a real phone on the dev number, and
the deploy's runbook is written and run, with the first real calls on production
watched.

**Why:** Each phase ends proved on a real call, not only in tests - Phase 10's E07.
These calls involve Twilio, the relay and OpenAI together, which tests stand in for.

**Depends on:** F01-F28 · **Size:** S · **Status:** To do · **Deploy note:** the
production runbook below.

## Build

- The walk, on the dev number (480) 530-8582 with the dev TwiML App - never
  production's number on a laptop (`TWILIO-SETUP.md`, "Before you start"):
  - a call to us with nobody free - Seri answers, takes a name, an email and a time;
    the lead page shows what she heard; the queue shows "Wants a call" with the
    time;
  - rung 20 seconds, nobody picks up - Seri; the agent who let it ring is switched
    off;
  - an agent comes free mid-call - the offer, the transfer;
  - a list customer presses 1, nobody free - Seri; the card shows the time;
  - Seri's own transfer nobody took - she comes back;
  - a hidden number - she asks for one;
  - a hang-up before a time - the next-day call (made due by the clock stood in),
    "yesterday", the transfer; no answer - the voicemail with the day;
  - Seri off - a new caller missed: the line, no text; an SMS lead: the text.
- `docs/DEPLOY.md`, "Phase 11's deploy": the order, the migrations, what to watch.

## Done when

- [ ] Each step of the walk seen, written under *As built*.
- [ ] `npm run e2e` with every path.
- [ ] `docs/DEPLOY.md`, "Phase 11's deploy", written.
- [ ] The first calls on production after Jeel's deploy seen.

## Tests

The walk and the e2e.

## Docs to update in the same commit

- `docs/DEPLOY.md`, `docs/TESTING.md`, `docs/MISSED-CALLS.md` Status, this tracker.

## Not in this ticket

Any fix the walk finds: a ticket of its own.

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
