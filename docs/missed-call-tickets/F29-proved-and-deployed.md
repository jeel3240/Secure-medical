# F29 · Proved on the dev number, and the deploy

**Goal:** Every path of the phase is walked on a real phone on the dev number, and
the deploy's runbook is written and run, with the first real calls on production
watched.

**Why:** Each phase ends proved on a real call, not only in tests - Phase 10's E07.
These calls involve Twilio, the relay and OpenAI together, which tests stand in for.

**Depends on:** F01-F28, F30 · **Size:** S · **Status:** In progress - the end-to-end script and the walk's helper done 2026-12-27; the walk and the deploy are Jeel's · **Deploy note:** the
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
- [x] `npm run e2e` with every path - 314 checks, 2026-12-27.
- [x] `docs/DEPLOY.md`, "Phase 11's deploy", written - 2026-12-27.
- [ ] The first calls on production after Jeel's deploy seen.

## Tests

The walk and the e2e.

## Docs to update in the same commit

- `docs/DEPLOY.md`, `docs/TESTING.md`, `docs/MISSED-CALLS.md` Status, this tracker.

## Not in this ticket

Any fix the walk finds: a ticket of its own.

## As built

So far, 2026-12-27:

- **The end-to-end script, every path.** Three paths had no step: 29g, the next-day
  call reaching a machine - Uma rings again, hangs up on Seri, and the next calling
  day's call gets the next-day voicemail with the day and our number, no name held so
  none said, one try; 29h, a hidden number (`anonymous`) - Seri asks for the best
  number, it names nobody until she reads it back and it is confirmed, then a lead
  made with it, called in, call permission only, her name and a time booked, never
  texted; 29i, an agent come free - Vic talks to Seri with nobody free, Maya comes
  free, the brief asks for the connect offer in place of the email, his yes rings
  Maya with its end back to Seri, Maya takes him: answered, transferred, no callback.
  314 checks, every one passing.
- **`npm run dev:call-back -- <phone>`** (`backend/scripts/dev-call-back.ts`): the
  next-day call placed now - the clock stood in, every other rule the dialler's - so
  the walk needs no wait. Tried on the laptop: the usage line, a number off
  `AUTO_CALL_TEST_NUMBERS` refused, a test number with nobody due refused, nothing
  placed.
- **F30**, found writing the runbook: what the old code takes in between `migrate`
  and `up` had no grant for good; the worker now writes them by itself. Built and
  merged before the runbook named it.
- **The runbook**, `docs/DEPLOY.md`, "Phase 11's deploy": no setting and no
  `twilio:configure`; 057-066 in order, each safe for the old code's minute; what
  changes from `up`, to tell the agents; the logs, one test call to Seri and one
  hang-up for the next-day call; what to watch; Seri stopped by antibiotics' Calls
  switch.
- The walk on a real phone, and the deploy: Jeel's.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
