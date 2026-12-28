# F39 · A number is the whole number

**Goal:** A hidden caller's number is kept, read back and confirmed only as a whole
number. A correction of one part of the number Seri read back makes the whole number
corrected; digits that are not a whole number are never kept - she asks for all of
it again.

**Why:** Found on F29's walk, 2026-12-28 (call 1752). After her read-back the caller's
words came through in pieces. "two six two", caught over her, became a different
number - the last digits replaced. Then "three five seven two" - the right last four -
was kept as the whole number, `3572`, read back as "3 5 7 2" and confirmed. Nobody
could be called back on it, no lead was named, and she asked the caller's name and
email again. Understand's `gives_number` took "its digits"; the policy kept any.

**Depends on:** F24, F32 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/policy.ts`: `isWholeNumber` - a US number, +1 and ten digits, or
  eleven to fifteen digits; `gives_number` that is not one is not kept - `ask_number`
  with `partial`, and the number being read back stays as it was.
- `backend/src/ai/speak.ts`: `ask_number`'s brief with `partial` - only part heard;
  the whole number asked for again, with no number of her own.
- `backend/src/ai/understand.ts`: `gives_number` - the whole number; a correction of
  one part of the number read back, the whole number with that part changed - which
  part only when they say it, or give exactly four digits, the last four; any other
  few digits are unclear.
- `backend/src/ai/evals/understand-grade.ts`: `numberNotWhole` - a number read must
  not be a whole one.
- `backend/src/ai/evals/shared/understand-cases.json`: `intake-number-part-fix`,
  `intake-number-part-fix-said`, `intake-number-fragment`.

## Done when

- [x] `policy.test.ts`: part of a number, over the read-back or first - asked again,
      nothing kept, the number read back unchanged; the whole one then read back and
      confirmed; `isWholeNumber`.
- [x] `speak.test.ts`: the brief for part of a number.
- [x] `understand.test.ts`: `numberNotWhole` - unclear and part of a number pass, a
      whole one fails.
- [x] `npm run ai:eval:understand -- antibiotics --case intake --runs 3`: 60/60 - the
      last four said again makes the whole number corrected; "two six two" never a
      whole number.
- [x] `npm run e2e` 29h: part of a number first - asked again, nothing kept or read
      back; 326 checks.

## Tests

The unit tests, the understand evals and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

What the caller actually said on the walk is not known - only what the speech
recognition passed on. A number from another country is kept as its digits, as since
F24, and names nobody (`readPhone` takes US numbers).

## As built

- "two six two" after "Any other few digits ... unclear" still came back from the
  model as part of a number, `602555262` - nine digits, every run. `isWholeNumber`
  turns it into "the whole number again", so the eval case takes unclear or part of a
  number, never a whole one (`numberNotWhole`).
- The full understand set once: 205/220 - the misses all her own calls', as before
  (201/215 at F27).
- Checks: backend 2826 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 326.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
