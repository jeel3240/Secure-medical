# F33 · A date means the next one

**Goal:** A day and month said for a call back - "January tenth" - is the next one to
come, never one already past.

**Why:** Found on F29's walk, 2026-12-27, step 3. Asked for a time, the caller said
"January tenth". Understand writes a date as YYYY-MM-DD and put this year's on it,
2026-01-10; the brain found no time left on that day (`none_left`) and Seri told the
caller "Saturday, January 10th is outside our team's working hours" - two weeks
before the Sunday they meant. `resolveTime` (`backend/src/ai/policy.ts`) took a date
as written.

**Depends on:** F12 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none.

## Build

- `backend/src/ai/policy.ts`: `dateAhead(date, today)` - a date before today is the
  same day and month next to come, this year's if still ahead, else next year's;
  `resolveTime` applies it, and so the day said alone (`dayForCallback`, which reads
  the day through `resolveTime`).

## Done when

- [x] `policy.test.ts`: "January tenth" said in December - next January at its hour;
      last year's written, this year's; today and later as said; a day alone -
      next year's Tuesday asked for its time, next year's Saturday refused as a
      closed day.

## Tests

The policy's unit tests.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

Understand's prompt: it still writes this year's on a date - the code decides, as it
does every other part of a time.

## As built

- As built above. The refusal words Seri chose for `none_left` - "outside our team's
  working hours" - are speak's; with the date right, a day two weeks out is `too_far`
  and worded as such.
- Checks: backend 2796 tests, lint, tsc; e2e 317.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
