# F37 · Never silent after a refused action

**Goal:** When the call's own check refuses the action Seri's policy chose, she
always says something next - what the action needed, asked again - and the
caller's next words are understood as their own turn.

**Why:** Found on F29's walk, 2026-12-28 (call 1752). The booking was refused (F36's
cause). The policy's reply after a refusal drops the ending, and with nothing else
in it she said nothing (`quiet`). The refusal note then stayed the newest thing
after her last reply, so every "yes" the caller said was read as the same refusal -
no understanding, the same empty reply - and the call sat silent until they hung up.
Any refusal with nothing else to say did the same.

**Depends on:** F18 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/policy.ts`: `afterRefusal` - pure: a refused booking has the time
  said back to confirm (the check's own advice), agreed afresh, or asked when none
  was said back; a refused transfer, that everyone is busy - once - and the time
  asked; anything else, her open question again, else that she is here.
- `backend/src/ai/brain.ts`: `readHistory` - a refusal is this turn's only: a lead's
  words after the note are a turn of their own; it names the action refused. `reply`
  - a refused turn with nothing left to say but the ending takes `afterRefusal`.

## Done when

- [x] `policy.test.ts`: each of `afterRefusal`'s answers; the time said back, its yes
      books it, its no asks the time.
- [x] `brain.test.ts`: a refused booking with nothing else - the time said back in
      the brief's exact words, no `quiet`, no action; the history read after a
      refusal names it, and the lead's words after it are understood, not refused.
      Both fail on the old brain.
- [x] `ai-agent-live-check` 207; `npm run e2e` 324.

## Tests

The unit tests, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

What the check refuses - F36 made the booking that started it pass. A refusal is
still logged `ai_policy.guard`: a bug of the policy's, to report when seen.

## As built

- As built above. On a refused turn, the policy's own reply stands when it holds
  anything besides the ending and saves - as before.
- Checks: backend 2818 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 324.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
