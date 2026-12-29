# F48 · Seri's next-day call follows Taking calls, never a Calls switch

**Goal:** Seri's next-day call - to whoever hung up on her, or before she answered,
without giving a time - goes whatever any bucket's Calls switch says. It waits only
for what it needs: someone with Taking calls on to put them through to, calling
hours, a call permission, and Seri able - automated calls on, the bucket's pack, her
key, her health. The switch stops her own calls to its leads only.

**Why:** F47 left the next-day call with the switch - an outgoing call, and the
dialler gave it room only where a bucket's calls were on - Claude's pick while Jeel
was away, to confirm. Jeel, 2026-12-28: "it should depend on taking call on off
right?? not antibiotic on off". They called us; the call only finishes what their
call began, and its whole point is an agent to put them through to.

**Depends on:** F25, F26, F27, F47 · **Size:** S · **Status:** Done 2026-12-28 ·
**Deploy note:** none of its own - in Phase 11's deploy.

## Build

- `backend/src/db/buckets.ts`: `SERI_TAKES_BUCKET_SQL` - a pack, never the switch.
- `backend/src/ai/settings.ts`: `readSeriTakesAnywhere` - a bucket with a pack, and
  her key; `seriBucketIds` - every bucket with a pack, whatever its switch, so her
  health is asked for the buckets her next-day calls may be in.
- `backend/src/worker/auto-calls.ts`: `DialDeps.seriTakes`; the next-day calls' room
  is the room anyone free makes whenever she takes calls at all, even with every
  bucket's calls off; her health asked before them; `placeCallBack` given
  `seriTakes`. Her calls to a bucket's leads keep `seriOn` and `callable`.
- `backend/src/worker/index.ts`: `seriTakes` wired. `backend/scripts/dev-call-back.ts`
  and `backend/scripts/end-to-end.ts` the same.
- `backend/src/db/call-backs-due.ts`: due with the bucket's pack, its switch never
  read.
- `backend/src/db/auto-calls.ts`: `startCallBack` refuses `bucket_off` for no pack,
  held back or her off - never the switch.
- `backend/src/ai/answer.ts`: `seriGreeting` reads the switch only for her own call
  (`sales`), never for `call_back`.
- `frontend/src/pages/admin/ConfigPage.tsx` and `backend/src/cli/bucket.ts`: off says
  "Seri still answers calls to us and calls back whoever hung up on her."

## Done when

- [x] `auto-calls.test.ts`: every bucket's calls off - her next-day call placed in the
      room anyone free makes, no lead looked up; nobody free - none; she takes calls
      nowhere - none; calls off, her health still asked and a held bucket left out.
- [x] `auto-dial-live-check`: with every bucket's calls off, the real room and the real
      due list - her next-day call placed, no lead's.
- [x] `call-backs-due-live-check`: calls off - the same due; no pack - none.
- [x] `auto-calls-live-check`: `startCallBack` with its bucket's calls off - placed; no
      pack - `bucket_off`.
- [x] `ai-agent-live-check`: calls off - her next-day call's greeting, word for word;
      no key - not hers; `seriBucketIds` keeps a bucket with its calls off.
- [x] `activity-live-check`: `readSeriTakesAnywhere` yes with no bucket's calls on; no
      key or no pack - no.
- [x] `ConfigSwitches.test.tsx`: the card and the confirm.
- [x] Every live check, `npm run e2e`, both test suites, lint, both tsc,
      `docker compose build api worker`.

## Tests

The unit tests, the live checks, the frontend tests and the end-to-end script.

## Docs to update in the same commit

`docs/MISSED-CALLS.md` (the rule, Decisions, History), `docs/AUTO-CALLS.md`,
`docs/AI-AGENT.md`, `docs/ADMIN.md`, `docs/BUCKETS.md`, `docs/DEPLOY.md`,
`docs/TESTING.md`, F47's ticket, F29's, this tracker.

## Not in this ticket

- **A second next-day call**: still one try (`MISSED-CALLS.md`, "Not in this phase").
- **A switch to stop next-day calls alone**: none. `AUTO_CALLS` off, or her key taken
  out, stops them with every automated call (`DEPLOY.md`).

## As built

- As built above. `dialRoom`'s `callable` and `callBacksDue`'s held list kept as they
  were: the room comes from `callsToPlace` either way, so the next-day calls' room is
  the same number, given whenever she takes calls.
- Checks: listed under *Done when*.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
