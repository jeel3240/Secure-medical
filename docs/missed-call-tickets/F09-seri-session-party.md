# F09 · Seri's session: whom she is talking to

**Goal:** The relay starts Seri on a call to us and on a list customer's call; she
knows the party - a lead, a new caller, a list customer - with what we hold about
them, and the bucket whose pack and lines she uses; her endings on such calls are
not held up waiting for a machine verdict that never comes; her failures there count
toward her health.

**Why:** Today she is on a lead's automated call only: `startAiCall` and
`resumeAiCall` (`backend/src/ai/relay-store.ts`) take an automated call joined to a
lead; `seriGreeting`, `callPackKeySql` and `loadCallLines` find the bucket through
the call's conversation, which a call to us never has; `book_callback` and
`end_call` wait up to 15 seconds for a machine verdict (`VERDICT_WAIT_MS`,
`backend/src/ai/conversation.ts`) that a call to us never gets; `fallbackStreak`
(`backend/src/ai/health.ts`) finds her bucket through `conversations`.

**Depends on:** F07 · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none -
nothing sends such a call to the relay until F18.

## Build

- `backend/src/ai/relay-store.ts`:
  - `startAiCall` and `resumeAiCall`: a call to us (`inbound`) or a list customer's
    call as well as a lead's automated call;
  - `AiCall`: the party - lead or list customer - with first name, last name and
    email we hold, and the phone.
- `backend/src/ai/brain.ts` `BrainSetup`: the party and what we hold.
- `backend/src/db/buckets.ts` `callPackKeySql`, `callCallsOnSql`;
  `backend/src/db/call-script.ts` `loadCallLines`; `backend/src/ai/answer.ts`
  `seriGreeting`: the bucket of a call to us - the lead's newest conversation's -
  and of a list customer's call - their list's.
- `backend/src/ai/relay.ts`: no `verdict` passed for a call to us, so an ending is
  not held for one.
- `backend/src/ai/health.ts` `fallbackStreak`: her calls to us and list customers'
  calls counted, the bucket found through the lead or the list.

## Done when

- [x] `ai/relay.test.ts`, `ai/resume.test.ts`: a call to us and a list customer's
      call taken and resumed; an ending on a call to us not held for a verdict.
- [x] `backend/scripts/ai-agent-live-check.ts`: `startAiCall` on each kind of call,
      against Postgres; the bucket, pack and lines found for each.
- [x] `backend/scripts/health-live-check.ts` (or `ai/health.test.ts` with its SQL in
      a live check): three fallbacks on calls to us hold her back for that bucket.
- [x] `ai/brain.test.ts`: `BrainSetup` carries the party; her own calls unchanged.

## Tests

Unit tests for the relay and the brain's setup; live checks for the SQL that finds
the call, its party, its bucket and her streak.

## Docs to update in the same commit

- `docs/AI-RELAY.md` (the calls it takes), `docs/AI-AGENT.md` ("What Seri knows",
  "Limits and backups"), `docs/AI-BRAIN.md` (the setup), `docs/TESTING.md`.

## Not in this ticket

The mode and the comeback (F10); her readiness in the api (F11).

## As built

2026-12-26. As the ticket, with these differences:

- **One SQL for a call's bucket**, `callBucketIdSql` (`backend/src/db/buckets.ts`):
  the conversation's, else the list's, else - for a call to us only - the lead's
  newest conversation's. `callCallsOnSql`, `callPackKeySql`, `loadCallLines` and
  `fallbackStreak` read it. An agent's own call has none: the lead fallback is a
  call to us's alone, which the live checks caught.
- **A call to us must be marked `seri_ready_at`** for `startAiCall` and
  `resumeAiCall` to take it - Seri never answers one she was not handed.
- **A list customer's email** is their newest given, else the file's, through
  `newestGivenEmailSql`, now shared with `confirmEmail`.
- **`BrainSetup.lead`** gains `lastName`, `email` and `party`, optional, so her own
  calls read as before.
- **Two checks changed with the rule**: `auto-calls-live-check`'s "no lines for a
  call that is not the robot's" now proves a call to us has its bucket's lines and
  an agent's own call none.

Proved by:
- `relay.test.ts` (57): a call to us waits on no verdict; `resume.test.ts`,
  `brain.test.ts` unchanged and passing;
- `ai-agent-live-check` (179): a call to us refused until handed to her, then
  started with all we hold; resumed; a list customer's call started with their
  newest email, recorded naming them; each call's pack, switch, lines and greeting;
  three fallbacks on calls to us hold her back;
- every live check; the backend at 2,634, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
