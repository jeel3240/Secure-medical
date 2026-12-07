# B18 · The script per call

**Goal:** a robot call's script - its words and the transfer's ring - is the one of the call's own bucket, and a bucket with no robot script (every new bucket, Jeel 2026-11-27) gets none, never antibiotics'.

**Why:** today every lookup is "the active script" (`loadActiveCallScript`,
`backend/src/db/call-script.ts`), read fresh on every `/auto/*` webhook, and again in
`backend/src/db/lead-texts.ts` (the link), `backend/src/db/auto-calls.ts`
(`transferContext`, the `scripted` check) and the relay's `callSettings()`
(`backend/src/ai/relay-store.ts`, which already knows the call). With two buckets, a
weight-loss call would speak antibiotics' words.

**Depends on:** B08, B15 · **Size:** M · **Status:** Done 2026-11-30 - each robot call
speaks its own bucket's script; migration 032 drops one active script in all ·
**Deploy note:** a
migration that only drops an index, after the code stops relying on it.

## Build

- `db/call-script.ts`:
  - `loadScriptForCall(q, callId)` - the call's conversation, its flow's bucket, that bucket's active script, or `null` when the bucket has none;
  - `loadBucketScript(q, bucketId)`;
  - `loadActiveCallScript` removed.
- `backend/src/api/twilio-webhooks.ts`: the `loadScript` dependency takes the call;
  every route that loads a script passes the call it is answering - `/auto/answer`,
  `/auto/gather`, `/auto/ai-after`, `/auto/amd`, `/auto/after`, `/auto/hold`,
  `/auto/offer`.
- `db/lead-texts.ts`: `sendCallLinkText(leadId, callId)` - the call's script's link
  text, not a fresh `WHERE is_active`.
- `db/auto-calls.ts`: `transferContext` - the call's script's first step;
  `startAutomatedCall`'s `scripted` check - the conversation's bucket has an active
  script.
- `ai/relay-store.ts`: `callSettings(callId)`; `ai/relay.ts` passes the call it has.
- Admin > Configuration keeps showing the one bucket's script (`onlyBucket`) until B31.
- A migration dropping `call_scripts_one_active`.

## Done when

- [x] `scripts/auto-calls-live-check.ts` (or a new `script-per-call-live-check.ts`):
      two buckets, each with an active script - a call on bucket B's conversation gets
      B's first question, B's link text and B's voicemail line; a call on A's gets A's.
- [x] `scripts/call-script-live-check.ts`: one active script per bucket; two active in
      two buckets allowed.
- [x] `src/api/__tests__/auto-call-webhooks.test.ts`: every route asks for the script
      of the call it is handling.
- [x] `src/ai/relay.test.ts`: `callSettings` asked with the call.
- [x] `scripts/lead-texts-live-check.ts`: the link is the call's script's.
- [x] `npm run e2e` passes (one bucket, unchanged words).

## Tests

The live checks, the route and relay unit tests, the e2e.

## Docs to update in the same commit

`docs/AUTO-CALL-SCRIPT.md` ("The script"), `docs/AUTO-CALLS.md` ("How a call is placed"), `docs/AI-AGENT.md` (her
stop line and words come from the call's script), `docs/SCHEMA.md` (the dropped
index), `docs/WORKFLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

The dialler's per-bucket robot switch (B34); Admin's picker (B31).

## As built

- **`conversationScriptIdSql(conversation)`** (`db/call-script.ts`): the active
  script of a conversation's bucket, as SQL - conversation, its flow, the flow's
  bucket, that bucket's active script. `loadScriptForCall(q, callId)` reads it for a
  call; the link text, `transferContext` and `startAutomatedCall` use the SQL
  itself, so each is one query, as before. `loadBucketScript(q, bucketId)` is Admin >
  Configuration's, for `onlyBucket`. `loadActiveCallScript` is gone.
- **The webhooks:** `loadScript(callId)` on all eight reads - the ticket's seven
  routes, `/auto/after` twice (the lead's own agent not taking it, and an offer not
  taken).
- **The link:** `sendCallLinkText(leadId, callId)` reads the words through the call,
  and only when the call is that lead's - a mismatched pair sends nothing
  (`sms.no_template`). In `/auto/ai-after` the link is set inside a callback, which
  the compiler cannot follow, so its variable is cast rather than narrowed to null.
- **`startAutomatedCall`'s `no_script`** now means the conversation's bucket has no
  active script. `dialRoom`'s `scripted` still asks whether any bucket has one: B34
  makes the dialler per bucket. Until then a lead in a bucket with no script would be
  refused, and recorded, on each look - none can exist before B24 starts a second
  bucket's conversations.
- **Seri's relay** asks `callSettings(callId)` for the call named in `setup`. A call
  that is not a robot call now gets no script and closes as `no_script` before
  `startAiCall` refuses it by name; Twilio only connects her to calls we placed.
- **`seedBucket`** (`scripts/seed.ts`): a check's own bucket with its flow and, when
  asked, a copy of antibiotics' script with every line starting with the bucket's
  name - built beyond the ticket, so the checks see whose words a call speaks.
- **Fixed in passing:** `AUTO-CALL-SCRIPT.md`'s "Data" still said only one flow can
  be active, untrue since B08.
- **Counts:** `auto-calls-live-check` 141 to 149, `lead-texts-live-check` 16 to 20,
  `call-script-live-check` 39 - its three checks of the old index rewritten as the
  index gone, one per bucket, two buckets allowed; `auto-call-webhooks.test.ts` 126
  to 134; `relay.test.ts` 49, the call asked for checked in the setup test.
- **Seen failing first:** twelve breaks, each failing a check - the call's script
  any active one, or the first; the link the first active script's, or for any
  lead's call; Seri's transfer offer always antibiotics'; placing asking whether any
  script is active; Seri's settings for another call; the relay asking with no call;
  `/auto/offer` and `/auto/amd` reading another call's script; the webhooks' loader
  ignoring the call; 032 leaving the old index.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
