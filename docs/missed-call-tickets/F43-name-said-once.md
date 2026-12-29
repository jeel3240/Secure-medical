# F43 · A hidden caller's name said once or twice

**Goal:** On a call to us, Seri says the caller's name once or twice, as on any call -
the name taken on the call counts, not only one we held before it began.

**Why:** Found on F29's walk, step 9 a third time, 2026-12-28 (call 1755). From a
hidden number the caller was checked by name - "Am I speaking with Jeel?" - and she
then said "Jeel" in four replies running. Her brief says "You have already said their
name on this call" once she has said it (call 127), counted from the lead's record;
a hidden caller has none when the call begins, so the count stayed at nothing. F42
named the name in her brief, so she used it - and nothing told her it was said.

**Depends on:** F42 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/brain.ts`: `firstName` - the lead's first name as the call knows
  it: the one we held, or on a call to us the one taken on it (`heldName` once the
  name is done - given, or ours checked). Used to count the replies that said it
  (`readHistory`) and for the brief (`replyBrief`).

## Done when

- [x] `brain.test.ts`: a name given on a call to us, said in her reply - the next
      brief says it is said; shown failing on the old brain.
- [x] `ai-agent-live-check` 207; `npm run e2e` 327.

## Tests

The brain tests, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

Her persona (`speakSystem`) is written when the call begins, with the name we held
then - none for a hidden caller; her brief carries the name taken since (F42).

## As built

- As built above.
- Checks: backend 2840 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
