# F11 · Seri's readiness, in the api

**Goal:** The api can tell, at once and without waiting on OpenAI, whether Seri can
take a call for a bucket - automated calls on, the bucket's Calls switch and pack,
and her health not holding her back - from inside the transaction that decides a
call.

**Why:** Her health check - the OpenAI probe and the fallback streak - runs only in
the worker (`seriReadiness`, `cachedProbe`, `fallbackStreak`; `backend/src/worker/index.ts`);
the api is given only the OpenAI key (`backend/src/api/index.ts`). A probe can take
5 seconds (`PROBE_TIMEOUT_MS`), which a caller must not hear. The bucket of a call to
us is known only inside `startIncomingCall`'s transaction, a new caller's included.

**Depends on:** F09 · **Size:** S · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none -
nothing asks until F18.

## Build

- `backend/src/ai/health.ts` (or `backend/src/ai/settings.ts`): `seriCanTake(q,
  bucketId)` - `onWithKey` on the bucket, its pack compiled in, `fallbackStreak` not
  holding it, and the last probe's answer - the probe refreshed in the background,
  never awaited on a call.
- `backend/src/api/index.ts`: the cached probe wired into the api's deps, only when
  automated calls are on.
- `backend/src/db/calls.ts` `startIncomingCall`: takes a `seriCanTake` to ask inside
  its transaction, once the bucket is known; nothing done with the answer yet.

## Done when

- [x] `ai/health.test.ts`: each reason she cannot - automated calls off, switch off,
      no pack, held back, the probe failing - and the probe never awaited.
- [x] `backend/scripts/health-live-check.ts`: `seriCanTake` against Postgres.

## Tests

Unit tests for the rule and the cache; a live check for its SQL.

## Docs to update in the same commit

- `docs/AI-AGENT.md` ("Limits and backups", "Switches and rollout"),
  `docs/ARCHITECTURE.md` if the api gains a background job, `docs/TESTING.md`.

## Not in this ticket

Using it (F18, F19, F22, F23).

## As built

2026-12-26. As the ticket, with these differences:

- **`backgroundProbe`** is new beside `cachedProbe`: it answers at once with the
  last answer - up before the first has come, since a failing call says goodbye
  and books a callback - and asks again in the background once a minute old.
- **`seriCanTake` is built in `api/index.ts`** and handed to the app as
  `AppDeps.seriCanTake`, absent in tests that do not need her.
- **`startIncomingCall` is not changed here**: nothing reads the answer yet, so the
  parameter waits for F19, which uses it.
- **`ARCHITECTURE.md` is unchanged**: the probe is a timer in the api's own process,
  described in `AI-AGENT.md`.

Proved by:
- `health.test.ts` (16): the probe answering at once, refreshed when stale, down on a
  throw; each reason she cannot take a call;
- `health-live-check` (39): `seriCanTake` against Postgres - switched off, on, OpenAI
  down, no bucket, three fallbacks;
- the backend at 2,643, lint, types; the api starts (the images built, health 200).

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
