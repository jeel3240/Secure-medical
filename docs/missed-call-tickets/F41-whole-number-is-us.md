# F41 · Only a US number is whole, and only as said

**Goal:** A number is kept, read back and confirmed only as a US number the caller's
words bear out: never another country's run of digits, and never a whole number the
model made from a few digits and the number read back.

**Why:** Found building F40, 2026-12-28. F39 took eleven to fifteen digits as another
country's whole number; in the eval "two six two" said over a read-back came back once
as fourteen digits - the read-back's and theirs run together - and passed as whole.
And two runs in fifteen made it a whole US number, the last digits replaced: the
walk's wrong number (call 1752). Another country's number names nobody and is never
dialled (`readPhone` takes US numbers).

**Depends on:** F39 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/policy.ts`: `isWholeNumber` - +1 and ten digits only.
- `backend/src/ai/understand.ts`: `digitsSaid` - the digits their words say, words
  or numerals, "double five" two, "seven hundred" three. `numberFromWords` - fewer
  than ten said, the model's number stands only where the part is clear: they named
  it ("the area code is ...", "... at the end") or said exactly four, the last four;
  otherwise only the digits said are kept - part of a number, asked again. `parseActs`
  applies it to `gives_number` with the lead's words.

## Done when

- [x] `policy.test.ts`: `isWholeNumber` - nine, fourteen digits, another country's,
      ten without +1 are not whole.
- [x] `understand.test.ts`: `digitsSaid`; `numberFromWords` - ten said, the last four,
      a part named stand; "two six two" is "262", made whole or not; no digits, none;
      no words, as written.
- [x] `npm run ai:eval:understand -- antibiotics --case intake-number-fragment --runs
      15`: 15/15; every call-to-us case 87/88 over four runs, the one miss an email
      decline read as "think about it", in a prompt F41 does not touch.
- [x] `ai-agent-live-check` 207; `npm run e2e` 327 - "seven hundred" counted whole.

## Tests

The unit tests, the understand evals, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

"one" said as a word - "the same one" - counts as a digit: one digit is never a
whole number, so she asks again. A caller whose number is another country's is asked
for it until they hang up; their words stay in the call's record.

## As built

- As built above.
- Checks: backend 2834 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
