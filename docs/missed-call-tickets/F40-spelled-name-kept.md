# F40 · A spelled name is kept as spelled

**Goal:** A caller who spells their name out - "Kristin, k r i s t e n" - has it kept
as spelled, Kristen, not as it sounded.

**Why:** Found on F29's walk, 2026-12-28 (call 1752). The caller said their name and
spelled it, "Jeanne, j e e n"; Seri kept "Jeanne" and said it back. A name spelled is
the caller saying exactly how it is written.

**Depends on:** F14 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/understand.ts`: `withSpelling` - letters spelled out right after a
  name part replace it; with one part given, letters starting with its letter
  replace it; letters followed by "at" are an email's. `parseActs` takes the lead's
  words and applies it to `gives_name`. The prompt: a name spelled out is part of
  `gives_name`, not unclear.
- `backend/src/ai/brain.ts`, `backend/src/ai/evals/understand-run.ts`: `parseActs`
  given the lead's words.
- `backend/src/ai/evals/shared/understand-cases.json`: `intake-name-spelled`,
  `intake-name-spelled-last`.

## Done when

- [x] `understand.test.ts`: `withSpelling` - Kristen, Kohl, Jeen, with dashes; nothing
      spelled, an email spelled, letters after another word left alone; `parseActs`
      with the lead's words.
- [x] `npm run ai:eval:understand -- antibiotics --case intake --runs 4`: both
      spelled names right every run.
- [x] `npm run e2e` 29k: "It's Kim, k y m" kept as Kym; 327 checks.

## Tests

The unit tests, the understand evals and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

A name she says back is still not read back for confirming, as since F14: the
email and number are.

## As built

- First the prompt alone: told the spelling wins, the model kept "Kristin" in three of
  five runs - it is also told words are sometimes misheard - and the longer prompt
  made "Monday around eleven" read as a no beside the time in two of five. So the
  code applies the spelling, as it reads back by code (F32), and the prompt keeps one
  short line - without it the model marked the letters unclear. It still adds unclear
  beside the name now and then, which changes nothing - the policy acts on the name -
  and the two cases allow it.
- Checks: backend 2830 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
