# F31 · Seri's words on a call we placed

**Goal:** When Seri takes a call we placed - a list customer's 1 nobody took, her own
call's yes nobody took - she never says "Thanks for calling", and her callback's
reason never says "Called us".

**Why:** Found on F29's walk, 2026-12-27, step 1. The robot called a list customer
on the dev number; they pressed 1 with nobody free and Seri answered: "Thanks for
calling eDrugstore, this is Seri. Everyone's busy right now..." - on our own call.
The callback she booked read "Called us; nobody was free - wants a call back." Both
came from the intake, which knew only calls to us (F12, F14): `intakeGreeting`,
`book`, speak's brief ("they called us") and understand's context ("The caller rang
us"). Her own call's comeback (F23) had the same brief, context and reason.

**Depends on:** F22, F23 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none.

## Build

- `backend/src/ai/instructions.ts` `intakeGreeting`: with `ours`, the comeback's
  opening - "Sorry, nobody could pick up just now - I'll take a few details so
  someone can call you back." - and the first question as before (the name we hold
  checked). `greetingFor` passes it.
- `backend/src/ai/answer.ts` `seriGreeting` and `backend/src/ai/relay.ts`: `ours` from
  the call's direction (`automated`) - no new Twilio parameter.
- `backend/src/ai/policy.ts`: `IntakeSlots.ours`, set by `startIntake`; `book`'s
  reason "Asked for a person on our call; nobody was free - wants a call back."
  (a specialist's: "Asked for a specialist on our call; nobody was free.").
- `backend/src/ai/brain.ts`: `BrainSetup.ours` to `startIntake`.
- `backend/src/ai/speak.ts`: the offer line "they asked for a person on our call";
  `backend/src/ai/understand.ts`: the intake's context names both ways in.

## Done when

- [x] `instructions.test.ts`: `ours` - the comeback's opening, the name still checked.
- [x] `policy.test.ts`: the reason on a call we placed; a call to us's record has no `ours`.
- [x] `speak.test.ts`: the brief on a call we placed.
- [x] `relay.test.ts`: a call to us greeted "Thanks for calling", the brain told it is
      not ours; a call we placed greeted "Sorry...", the brain told it is.
- [x] `ai-agent-live-check`: an inbound call's greeting and a call we placed's.
- [x] The end-to-end script's 29e: Zed's greeting and his callback's reason.
- [x] The understand evals' intake cases.

## Tests

The unit tests above, the live check, the e2e and the evals.

## Docs to update in the same commit

`docs/AI-AGENT.md`, `docs/AI-BRAIN.md`, `docs/CALLBACKS.md`, `docs/MISSED-CALLS.md`,
`docs/TESTING.md`, this tracker.

## Not in this ticket

The robot's own words before the 1 (`CALL-LISTS.md`).

## As built

- **`ours`** is the call's direction, read where the greeting is made (`seriGreeting`,
  the relay's `greetingOf`) and handed to the brain (`BrainSetup.ours`), kept in the
  record (`IntakeSlots.ours`) - a record from before F31 has none and reads as a call
  to us, as it was.
- **The relay test** of a call to us had run on an automated call - the fixture's
  default - so it passed only while the greeting ignored the direction; it now runs
  on an inbound one.
- Checks: backend 2792 tests; `ai-agent-live-check` 203; e2e 315; understand's intake
  cases 14 of 15 on the first run, the one miss (`intake-email-fix`) 3 of 3 on both
  the old and the new context line - the model's variance.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
