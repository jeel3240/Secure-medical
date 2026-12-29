# F44 · Someone else on a number we hold is asked their email

**Goal:** On a call to us from a number we hold - shown or hidden - a caller who is
not the person we hold is asked for their own email: the one we hold is the held
person's, not theirs.

**Why:** Found on F29's walk, step 10, 2026-12-28 (call 1756). The number given from a
hidden phone was a list customer's; she checked "Am I speaking with Jessica?", the
caller said "No. It's Ben.", and she went straight on to the time - the email we hold
for Jessica counted as his. He gave one anyway; nothing was waiting for it, so it was
let go - only his words in the call's record. The design already says another name is
someone else on the line - nothing more of theirs fills the record, what she heard is
kept for the agent (`MISSED-CALLS.md`, F15) - and she asks only for what is missing:
for him, his email is.

**Depends on:** F34 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/policy.ts`: in `decideIntake`, while the name we hold is being
  checked, a no to it - "No", "that's not me" - or another first name given in its
  place, by the rule the record fills by (`heardIsHeld`, `core/heard-details.ts`), is
  someone else: an email done only because we hold one (none heard on the call) is
  asked again.

## Done when

- [x] `policy.test.ts`: from a hidden number we hold - a no and another name, another
      name alone, "that's not me" then a name - the email asked; the held person
      herself, in any case, not; from a number we hold, not hidden, the same. Shown
      failing on the old policy.
- [x] `ai-agent-live-check` 207; `npm run e2e` 327.

## Tests

The policy tests, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

- What his email fills: nothing - another name stops the record filling (F15); it is
  kept in what she heard, for the agent.
- A nickname of the held person ("Cal" for "Calvin") counts as someone else, as F15
  takes it: she asks an email they may already have given - asked once, never lost.

## As built

- As built above.
- Checks: backend 2841 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
