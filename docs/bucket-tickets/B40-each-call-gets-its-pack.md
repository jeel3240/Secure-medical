# B40 · Each call gets its bucket's pack

**Goal:** when Seri takes a call, she is handed the pack of the call's bucket.

**Why:** until now the relay holds one pack for the process (`api/index.ts` passes it
to the relay; `ai/relay.ts`). With B36-B39 a pack carries everything per campaign; this
connects it to the call.

**Depends on:** B15, B36, B37, B38, B39 · **Size:** S · **Status:** Done 2026-12-01 -
each call its bucket's pack; a bucket with none the script's · **Deploy note:** none.

## Build

- `backend/src/ai/relay.ts`: when a call starts, the call's conversation, its bucket,
  its `knowledge_key`, then `pack(key)`; the brain for that call is built with that
  pack (`ai/brain.ts`). The relay no longer receives one pack at start-up - it
  receives the registry.
- `ai/relay-store.ts`, `startAiCall`: the key and version of that pack.
- `ai/answer.ts`: her greeting from that pack where it differs.
- A test pack (fixture only, never registered for production) to prove two packs.

## Done when

- [x] `src/ai/relay.test.ts`: a call in bucket B gets B's pack, a call in A gets A's;
      the record says which.
- [x] `scripts/ai-agent-live-check.ts`: the key and version saved per call.
- [x] `npm run e2e`: Seri's steps pass.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` (sections 2-4: where her knowledge comes from),
`docs/BUCKETS.md`.

## Not in this ticket

Her health per bucket (B41).

## As built

- **The relay** (`ai/relay.ts`) is handed the registry, every pack checked
  (`RelayDeps.packs`, `loadPacks()` in `api/index.ts` and the e2e), no longer one
  pack. At `setup` it reads the call's bucket's pack key with its lines
  (`CallSettings.knowledgeKey`, `pgRelayStore.callSettings`) and takes that pack
  before she takes the call: `startAiCall` saves its key and version, her brain is
  built with it, and the safety check holds her to its percentage. `ai_relay.started`
  carries the `pack`.
- **The call's bucket** is its conversation's (B15): one SQL fragment,
  `callPackKeySql` (`db/buckets.ts`), read by the relay's store and by `answer.ts`.
- **No pack, or a key the build lacks:** the session is closed (1011) before she
  takes the call - nothing saved or said - and `ai_relay.no_pack` logged, as with no
  lines. A fault: such a call never reaches her (below), and the api refuses to start
  on a bucket naming a pack it lacks (B36).
- **Picked back up after the line drops:** the pack the call started with
  (`ai_knowledge_key`, now given back by `resumeAiCall`), whatever its bucket names by
  then; a call the code before B36 started saved no key, and takes its bucket's - the
  case of a call started while the Phase 8 deploy migrates. Her action already chosen
  is carried out with no pack needed. The version is the build's, as before: the
  call keeps the one it started with.
- **Built beyond the ticket - a bucket with no pack is the script's:** `seriGreeting`
  (`ai/answer.ts`) sends a call to her only when its bucket names a pack compiled in.
  Before, with her switch on, a call the script placed in a bucket with a script but
  no pack (`callableBucketSql` allows it) went to her with antibiotics' pack - another
  bucket's lead would have heard eDrugstore's offer.
- **Built differently - her greeting:** the ticket asked for it from the pack where it
  differs; it holds nothing of a campaign - "Hi, is this John?" - so it is the same
  for every pack and `answer.ts` changes only whether she takes the call.
- **Built beyond the ticket - nothing left that hands every call antibiotics':**
  `loadKnowledge()` is gone; the tests, the evals and the replay name the pack they
  use, `pack('antibiotics')` (the evals per pack are B42's). `checkKnowledge` takes
  the pack's key every time, no longer `antibiotics` by default.
- **The test pack** (`ai/pack-fixtures.ts`), never registered: antibiotics' files with
  Acme Health's campaign - up to 30% off the first month, its own product objection,
  its brand and offer wherever antibiotics' answers and playbook say theirs, its own
  version so a record tells the two apart - checked by the loader like any pack. The
  relay tests hold it beside antibiotics'; the brain's and the campaign's tests of
  another pack use it in place of the packs each built by hand, and safety passes its
  every line at 30%.
- **`api.started`** names each pack and its version - `knowledge: "antibiotics
  approved-2026-11-23"` - seen in the production image, started on a scratch database.
- **Stale words fixed on the way:** `knowledge.ts`'s header said the campaign was read
  by no call yet; `AI-AGENT.md` still said the relay closed for no script
  (`ai_relay.no_script`, gone with B53); `brain.test.ts` still said safety allowed
  only 25% until B39.
- **Tests:** `relay.test.ts` 52 to 57 - two calls at once in two buckets, each with
  its own pack, record, brain and percentage; a bucket with no pack; a pack the build
  lacks; picked back up with the pack it started with, with its bucket's when none
  was saved, closed when the one it started with is gone, an action carried out with
  none. `auto-call-webhooks.test.ts` 154 to 156, `knowledge.test.ts` 59 to 60; jest
  2120 to 2128. The live check's new section, 11 checks on a real Postgres - each
  call's bucket's pack, Seri on and a bucket with no pack the script's, a pack the
  build lacks the script's, the key and version saved per call, the key given back on
  a reconnect. `npm run e2e`: 144 checks, every one passed - one new, the key and
  version saved on her call.
- **Seen failing first:** seventeen breaks, each failing a test - the first pack in
  the registry for every call; antibiotics' when the bucket has none; safety at, the
  brain given, or the record taking another pack's percentage, pack or version; a
  call picked back up with its bucket's pack, or none for a call with no key saved,
  or the first pack when its own is gone; no pack closed as refused; the pack not
  logged; `seriGreeting` taking no pack as antibiotics', or letting a key the build
  lacks through; the test pack keeping antibiotics' offer; the store giving
  antibiotics always, or no key back on a reconnect; the SQL reading the lead's
  conversation or the first bucket instead of the call's. Two were first caught by the
  compiler only, and one by a version the two packs shared - each rewritten, or the
  test pack given its own version, so a test had to catch it.
- **The grep:** `backend/src/ai/*.ts` names antibiotics only in the registry and its
  examples (`knowledge.ts`) and in the test pack it is built from.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
