# F35 · The end's log line says what was saved

**Goal:** `call.finished` - the log line for every call's end - says the outcome the
database saved, with Twilio's report beside it.

**Why:** Found on F29's walk, 2026-12-27. Calls to us that Seri took, saved `missed`,
logged `outcome: no_answer`; her next-day call that reached a machine, saved
`voicemail`, logged `outcome: answered`. The line logged Twilio's word, and
`finishCall` turns it into what is kept (`missed` for a call to us no person took,
`voicemail` for a machine the verdict took over). Whoever reads production's logs -
the runbook's "What to watch" - would read the wrong outcome.

**Depends on:** F18 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none - a log line's field.

## Build

- `backend/src/db/calls.ts`: `FinishedCall.outcome` - the outcome saved, null when
  nothing was; `finishCall` returns it from the statement that saves it.
- `backend/src/api/twilio-webhooks.ts` `recordEnd`: `call.finished` with `outcome`
  the saved one and `reported` Twilio's.

## Done when

- [x] `api/__tests__/calls.test.ts`: the log line - `missed` saved, `no_answer`
      reported.
- [x] `calls-live-check`, `auto-calls-live-check`: `finishCall`'s result with the
      outcome saved - `missed` for a call to us not answered, `answered`, null on a
      repeat report.

## Tests

The route test and the live checks.

## Docs to update in the same commit

`docs/LOGGING.md`, `docs/DEPLOY.md` (Phase 11's "What to watch"),
`docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

`durationSec` on a call to us Seri took stays 0, as saved: it is a person's talk
time; her part's length is in her turns.

## As built

- As built above; the left-open sweep reads only `missedLeadId`, unchanged.
- Checks: backend 2798 tests, lint, both tsc; `calls-live-check` 338,
  `auto-calls-live-check` 213; every live check (69); e2e 319.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
