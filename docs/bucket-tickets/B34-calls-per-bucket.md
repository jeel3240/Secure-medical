# B34 · Calls per bucket

**Goal:** the dialler calls only leads whose bucket has calls switched on and someone to
answer them - Seri on, or a robot script - checked by the dialler and again under the
lock; and a bucket switched on later does not crowd out new leads.

**Why:** Jeel, 2026-11-27: new buckets have no robot script - their calls are Seri's
(`BUCKETS.md`, "What follows the lead's bucket"). A new bucket starts with calls off.
Today the dialler has no bucket check (`backend/src/db/auto-dial.ts`), and
`startAutomatedCall` (`backend/src/db/auto-calls.ts`) refuses only when no script is
active anywhere. And T27's "new leads first" uses one global switch-on time: switching
on a second bucket's calls would make everyone already waiting in it count as new and
take the room ahead of antibiotics' fresh leads (review, 2026-11-27).

**Depends on:** B17 · **Size:** M · **Status:** Done 2026-11-30 - each bucket's
calls switch; a bucket called only switched on and with a script - Seri on standing
for one moved to B50 · **Deploy note:** additive - the old code reads neither column;
safe in Phase 8's one deploy.

## Build

- **Migration:** `buckets.calls_on BOOLEAN NOT NULL DEFAULT false` (antibiotics `true`)
  and `buckets.calls_since TIMESTAMPTZ` (antibiotics: the current `auto_calls_since`).
- `leadsToCall` / `stillDue`: only conversations whose bucket has calls on **and** can
  be answered - its Seri switch on (and ready, once B41 is in), or an active robot
  script; T27's order on `c.created_at > GREATEST(auto_calls_since, calls_since)`.
  A bucket with no script and Seri off places nothing - and while OpenAI is down the
  dialler waits, as it does today (A17).
- `dialRoom`'s `scripted`: some bucket with calls on can be answered.
- `startAutomatedCall`, under the lead's lock: refuses with `bucket_off` (calls off) or
  `no_caller` (no Seri and no script) - written as `call.refused` like the other
  refusals.
- `backend/src/db/buckets.ts`, `switchCalls(bucketId, on, by)`: as `switchTexts` (B26) -
  lock, no-op when unchanged, `bucket.switched` (`which: 'calls'`); on switch-on,
  `calls_since` set to now.
- `npm run bucket -- calls <key> on|off` - added to the `bucket` command, created here
  if B21 and B26 are not built yet (`backend/src/cli/bucket.ts`).
- `AUTO_CALLS` stays the master switch for the whole app.

## Done when

- [x] `scripts/auto-dial-live-check.ts`: a bucket with calls off - none of its leads
      picked; calls on, no script and Seri off - none; ~~calls on with Seri on -
      picked~~ (moved to B50, As built); antibiotics with its script and Seri off -
      picked, as today; the T27 order with a bucket switched on later - its waiting
      leads after the other bucket's new ones.
- [x] `scripts/auto-calls-live-check.ts`: `bucket_off` ~~and `no_caller`~~ refused
      under the lock, recorded - `no_caller` with B50; until then `no_script` (B18).
- [x] `scripts/activity-live-check.ts`: `bucket.switched` for calls.

## Tests

The live checks.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Who is called", T27's note, the refusals), `docs/AUDIT.md`,
`docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

The Admin button (B32); Seri's own switch (B35); what happens when Seri fails mid-call
on a bucket with no script (B51).

## As built

- **A script is required, Seri on or off.** The code won over the ticket: Seri reads
  her stop line and words from the call's script and falls back to it, and
  `/auto/answer` hangs up a call whose bucket has none - so a script-less bucket
  called because Seri is on would spend its lead's one call on a hang-up. "Seri on
  stands for a script" moved to B50, which moves those lines onto the bucket; the
  refusal stays `no_script` until then. Antibiotics, the one bucket with calls, is
  unchanged. (B50 then found her transfer's lines and her backup are the script's too:
  it is B53's.)
- **Migration 034:** `buckets.calls_on` (default off, antibiotics on) and
  `calls_since`, antibiotics' copied from `settings.auto_calls_since` - only in the
  worker's own ISO form: Postgres reads 'yesterday' as a time, where the code refuses
  it. Null, the fallback, orders the calls the same, the dialler taking the later of
  the two. Additive, so safe while the old code runs.
- **The dialler** (`leadsToCall`, `stillDue`): only a conversation whose flow's bucket
  is switched on with an active script (`CALLABLE_BUCKET_SQL`); new by
  `GREATEST(auto_calls_since, calls_since)`. The bucket is read once a look, as the
  list of flows that may be called (`CALLABLE_FLOWS_SQL`): joined to each
  conversation it took the look from 1.2 to 2.0 ms at 50,000 leads - all planning.
  As built 1.3 ms against 1.2; 2.2 to 2.5 against 1.9 to 2.1 with 200 due.
- **The room:** `callsOn` beside `scripted` (now "a bucket with calls on has a
  script"): every bucket off is its own stop, `calls_off`, logged at info - a
  decision, not the error `no_script` is.
- **Under the lock:** `bucket_off`, said before `no_script`; `blocked` and
  `already_called` before it.
- **`switchCalls`** (`db/buckets.ts`): the bucket's row locked, no write when
  unchanged, `bucket.switched` with `which`, `from`, `to`, `via`, and on switching on
  `since` and `previousSince`. `SwitchedBy` moved to `core/activity.ts`, shared with
  Seri's switch.
- **The command:** `npm run bucket -- calls <key> on|off` (`cli/bucket.ts`,
  `core/bucket-args.ts`); the key taken in lower case; an unknown key lists the
  buckets with their switches; switching on a bucket with no script says none of its
  leads is called until it has one. Run against a scratch database: every message and
  exit code as above. `dev-auto-call` names the command when refused `bucket_off`.
- **Admin > Configuration** still shows `AUTO_CALLS` as Automated calls On or Off; a
  bucket's own switch shows there with B32.
- **Checks:** `auto-dial-live-check` 86 to 100; `auto-calls-live-check` 143 to 158;
  `activity-live-check` 58 to 72; `calls-switch-upgrade-check` 9, new - it runs 034's
  own file in rolled-back transactions for a missing start and one the code cannot
  read; `seedBucket`'s `calls`, given to the checks whose second bucket has its robot
  called (`auto-calls`, `lead-texts`). Unit: `bucket-args.test.ts`, the worker's
  `calls_off` stop.
- **Speed:** a gate run showed Admin > Leads at 141 ms against 95 in B33's; `dev`
  and the branch on one database gave 95 to 97 for both - the run's noise, as B34
  touches nothing it reads.
- **Seen failing first:** seventeen breaks, each failing a check - the dialler
  ignoring the bucket; a bucket with no script callable; new leads by the app's start
  alone, and by the bucket's alone (caught only after a lead begun between the two was
  added); the room always on, or scripted by any script; no `bucket_off` under the
  lock, or every bucket read as on there; switching on keeping the old start, writing
  when unchanged, losing the start it replaced, not locking the row; 034 leaving
  antibiotics off, copying a time the code cannot read, or copying none; calls off
  reported as `no_script`; the key not lower-cased.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
