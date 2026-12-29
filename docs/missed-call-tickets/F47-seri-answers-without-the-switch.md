# F47 · Seri answers every call nobody takes, whatever any Calls switch says

**Goal:** A call that comes to Seri with nobody to take it - a call to us, a ring run
out, a list customer's 1 nobody took, her comeback after a transfer nobody took - is
hers whatever any bucket's Calls switch says. The switch stops her outgoing calls
only. She falls back to the line only when she cannot work: automated calls off on
the server, no key, no pack, OpenAI down, or paused after three failures.

**Why:** Found on F29's walk, step 12, 2026-12-28. With antibiotics' Calls off, a call
to us heard the line - and so would every caller: a new caller and a hidden number go
to the first bucket, antibiotics, and a list customer to their list's, antibiotics
for every list today. One bucket's switch silenced Seri for everyone. Jeel: "if
antibiotic off means all call off that is the issue" - the switch was built for her
calls to that bucket's leads (B34, B58), and F19 tied her answering to it while
antibiotics was the only bucket. Part A of the plan agreed in chat; Part B (lists
independent of buckets) not now.

**Depends on:** F19, F22, F23 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy
note:** none of its own - in Phase 11's deploy; the runbook says how to stop her
answering now (`DEPLOY.md`).

## Build

- `backend/src/ai/health.ts`: `seriCanTake` no longer reads `calls_on` - automated
  calls on, a pack this build holds, her key (`onWithKey`, still logging
  `ai_agent.no_key`), her fallback streak, OpenAI up. It is asked only for a call that
  came to her with nobody to take it (`startIncomingCall`, `handToSeriAfterRing`,
  `handListCallToSeri`, `seriComesBack`), never for an outgoing call.
- `backend/src/ai/answer.ts`: `seriGreeting` reads the call's bucket's switch only for
  a call she places - `sales`, her own; `call_back`, her next-day call - and never for
  `intake` or a comeback.
- `frontend/src/pages/admin/ConfigPage.tsx`: the Calls card off and its confirm add
  "Seri still answers calls to us." `backend/src/cli/bucket.ts`: the command says it
  too.

## Done when

- [x] `health.test.ts`: `seriCanTake` yes with the switch off, its query never naming
      `calls_on`; every other reason still no.
- [x] `health-live-check`: the same on a real database; no pack, no key - no.
- [x] `calls-live-check`: antibiotics' calls off, nobody free - a lead's call to us and
      a list customer calling back go to Seri, by the real `seriCanTake`; both checks
      fail on the old rule.
- [x] `ai-agent-live-check`: with the bucket's calls off, a call to us, a call we placed
      whose yes nobody took, and her comeback get her greeting; her own call and her
      next-day call do not; no key - not hers.
- [x] `ConfigSwitches.test.tsx`: the card and the confirm.
- [x] Every live check, `npm run e2e`, both test suites, lint, both tsc,
      `docker compose build api worker`.

## Tests

The unit tests, the live checks, the frontend tests and the end-to-end script.

## Docs to update in the same commit

`docs/MISSED-CALLS.md` (the rule, Decisions, History), `docs/AI-AGENT.md`,
`docs/ADMIN.md`, `docs/AUTO-CALLS.md`, `docs/BUCKETS.md`, `docs/INCOMING-CALLS.md`,
`docs/AUTO-CALL-TRANSFER.md`, `docs/CALL-LISTS.md`, `docs/DEPLOY.md` (Phase 11's
deploy: how to stop her answering), `docs/TESTING.md`, this tracker.

## Not in this ticket

- **Her next-day call** still follows the switch: it is an outgoing call, and the
  dialler gives it room only where a bucket's calls are on (`dialRoom`'s `callable`,
  `callBacksDue`, `startCallBack`'s `bucket_off`) - freeing it means changing the
  dialler. Claude's pick while Jeel was away; Jeel to confirm, and if not, its own
  ticket.
- **Lists independent of buckets** (Part B): the brand, the shared lines and voice,
  and Seri knowing a list's purpose - not now (Jeel, 2026-12-28).
- **Stopping her answering from the website**: there is no switch for it, by Jeel's
  wish - `AUTO_CALLS` or the key, on the server.

## As built

- As built above.
- Checks: backend 2845 tests, lint, both tsc; frontend 753 tests, lint, tsc; every live
  check (`health` 41, `calls` 340, `ai-agent` 213 among them); `docker compose build
  api worker`; e2e 327.
- Walked: F29's step 12 again (1766), 2026-12-28 - antibiotics' Calls off, nobody free,
  a call to us: Seri answered and booked the call back; no text; Calls back on.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
