# F32 · The read-back is what is kept

**Goal:** What Seri reads back - an email, a hidden caller's number - is exactly
what is kept, so a "yes" confirms what she said; and a correction of part of an email
after its read-back is taken as the whole email corrected.

**Why:** Found on F29's walk, 2026-12-27, step 3. Twilio heard "gmail dot month";
Seri read back "...gmail dot month, right?"; the caller said "dot com."; she said
"So your email is ...gmail dot com, is that right?" - and the caller's yes confirmed
`...@gmail.month`, which filled the lead's empty email. Two causes: speak worded
the read-back from a brief, and wrote what the conversation suggested, not what was
held; and "Dot com." was never taken as a new email, so the record still held the
first.

**Depends on:** F14, F24 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none.

## Build

- `backend/src/ai/speak.ts`: `readBackLine` - "Let me read that back: <the value>.
  Is that right?" - from `emailAsSpelled` (the part before the @ a character at a
  time, a mark by name; the rest as words) and `numberAsSpelled` (digit by digit, a
  US number in its groups); `isReadBack`; `spokenMoves` and the brief leave a
  read-back out, and the brief asks for no question and no email or number of its
  own when one follows; `ask_email`'s brief: never a guess read back.
- `backend/src/ai/brain.ts`: the read-back said by code last in the reply.
- `backend/src/ai/understand.ts`: `gives_email` covers a correction of part of the
  email just read back - the whole email, corrected.
- The evals: speak's two read-back cases go (the code says it now); understand gains
  `intake-email-part-fix` ("Dot com.") and `intake-email-part-fix-local` ("two n's").

## Done when

- [x] `speak.test.ts`: the spelled email and number, the line, never speak's step,
      the brief.
- [x] `brain.test.ts`: read back by code, speak not asked; a part corrected, read
      back whole, a yes confirming that one.
- [x] The evals: every intake understand case 3 of 3.
- [x] The end-to-end script's 29b and 29h: the read-backs by code.

## Tests

The unit tests, the evals and the e2e.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/AI-AGENT.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`,
this tracker.

## Not in this ticket

The lead's email `...@gmail.month` saved on the walk: the laptop's test lead; an
agent's Edit puts it right, recorded.

## As built

- **Said last, by code** (`brain.ts`): after the approved answers and speak's words,
  if any - so the question stays the last thing she says. A reply of only a
  read-back (and the detail kept) asks nothing of speak.
- **`spokenMoves`** leaves out the read-back and the detail kept (`save`) - a reply of
  only those needs no speak.
- **The evals**: speak 39 cases (20 shared, 4 a call to us), understand 217 (50
  shared, 17 a call to us); every intake understand case 3 of 3 (51 of 51). Speak's
  `intake_ask_email` fails as before F32 - 0 of 3 on the old brief, 1 of 3 on the new
  - on the grader's rule, not the read-back.
- Checks: backend 2794 tests; `ai-agent-live-check` 203, `details-heard-live-check`
  25; e2e 317.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
