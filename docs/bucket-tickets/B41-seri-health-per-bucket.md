# B41 · Seri's health per bucket

**Goal:** one bucket's Seri falling back holds back only that bucket's calls; OpenAI
being down holds back only the buckets that have her on.

**Why:** `BUCKETS.md`: a problem with one bucket's Seri stops only that bucket's. Today
`fallbackStreak` (`backend/src/ai/health.ts`) counts Seri's last three calls across the
whole app, and the dialler asks `seriReady` once per look and stops everything
(`worker/auto-calls.ts`).

**Depends on:** B15, B35 · **Size:** S · **Status:** Done 2026-12-02 · **Deploy
note:** none.

## Build

- `ai/health.ts`: `fallbackStreak(bucketId)` - the last three Seri calls of that
  bucket; `seriState(bucketId)` - off, paused for fallbacks, or OpenAI down (the
  OpenAI probe stays shared and cached as today).
- `worker/auto-calls.ts` and `db/auto-dial.ts`: the buckets that have Seri on but are
  not ready are left out of `leadsToCall`; the rest of the look goes on. The stop
  reason names the bucket (`bucketId`) when one is held back.

## Done when

- [x] `scripts/ai-agent-live-check.ts`: three fallbacks in bucket A pause A, not B.
- [x] `src/worker/auto-calls.test.ts`: A held back, B called; OpenAI down - only the
      buckets with Seri on held back.
- [x] `src/ai/health.test.ts`: per bucket.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` (A17's section), `docs/AUTO-CALLS.md` (the stop reasons),
`docs/LOGGING.md`, `docs/BUCKETS.md`.

## Not in this ticket

Anything about OpenAI itself.

## As built

- **`fallbackStreak(q, pauseMinutes, bucketId)`** (`ai/health.ts`): the last three
  calls of hers in that bucket - a call's bucket is its conversation's (B15) - all
  fallbacks, the latest within the pause. Fallbacks spread over buckets make no
  streak.
- **`seriReadiness`** in place of `seriState`: for each bucket whose calls go to her -
  its calls on, her switch on for it, a pack, her key (`seriBucketIds`, new in
  `ai/settings.ts`) - paused for its fallbacks, OpenAI not asked for it; then OpenAI,
  once, for the rest - down holds back every one of them. It answers the buckets held
  back, each with why (`openai_down`, `ai_fallbacks` - the names the robot's stops
  had), and OpenAI's error. None of hers: nothing asked. The probe stays shared and
  cached.
- **The look** (`worker/auto-calls.ts`): the held buckets go to `leadsToCall` and
  `stillDue` as `held`, and `callableFlowsSql` (`db/auto-dial.ts`) leaves them out;
  every other bucket's leads are called in the same look. The look reports `held`,
  `seriAsked` and `aiError`.
- **Built differently - Seri's health no longer stops the robot.** The ticket kept a
  stop reason naming the bucket. A held bucket is not the robot stopping - the other
  buckets' calls go on - so `openai_down` and `ai_fallbacks` left the robot's stop
  reasons (`DialLook.stopped`, `stopChange`) and became holds: `holdChanges` says which
  buckets started or stopped being held, and the worker logs each once -
  `ai_agent.openai_down` (`bucketId`, `err`) or `ai_agent.fallbacks_paused`
  (`bucketId`, `minutes`) when a hold starts, `auto_call.dialling_again` (`bucketId`,
  `after`) when it ends. A look that did not ask about her - no room - leaves the
  holds standing, as the old stop did; a bucket held for a new reason starts again.
  With one bucket nothing changes: OpenAI down, antibiotics is held back and nothing
  is placed, as before, logged with its id.
- **The dialler's `seriOn`** now means only her key: whether OpenAI answers is the
  readiness's, per bucket. The end-to-end script's dialler wires `seriOn` as the
  worker does.
- **Corrected in `LOGGING.md`**: `auto_call.dial`'s `stopped` listed `no_script` and
  not `calls_off`; it lists the code's values now, with `held`.
- **Counts:** `health.test.ts` 9 to 12; `auto-calls.test.ts` 23 to 27; jest 2193 to
  2200; `ai-agent-live-check` 153 to 162 - a streak a bucket's own, Seri's buckets
  with and without a pack, calls or key, and three fallbacks in antibiotics holding
  it back and not skin care, through the real streak; `auto-dial-live-check` 107 to
  111 - a held bucket's leads not due, asked again or not, every other bucket's still
  due. Every live and upgrade check, 36, passes; the e2e 144 of 144, OpenAI down
  holding antibiotics back by its id; the Docker build.
- **Seen failing first:** 17 breaks, each failing a check - the streak over every
  bucket's calls; OpenAI asked with every bucket paused; OpenAI down holding back
  none, or only the first; a paused bucket not held back; OpenAI down taken for every
  reason; Seri's buckets counting one with calls off, or no pack, or without her key;
  the held buckets not left out by the SQL; held not handed to the leads, or to each
  lead asked again; any hold stopping every call, as before; the holds not reported;
  a look that did not ask ending them; a new reason not a start; an end never
  noticed.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
