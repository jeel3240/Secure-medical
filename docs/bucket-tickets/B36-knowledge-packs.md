# B36 · Knowledge packs

**Goal:** Seri's knowledge is a set of packs, one per bucket, each compiled in and
checked at start-up; each call records which pack it used.

**Why:** today three JSON files in `backend/src/ai/knowledge/` are imported statically
(`ai/knowledge.ts`) and loaded once for the process (`api/index.ts`). The production
image carries only what is compiled, so a pack must be in a registry in code - a key in
the database cannot point at a file the build never imported (review, 2026-11-27).
Decision 7 (2026-11-27): a broken pack stops the API, as today.

**Depends on:** B07 · **Size:** M · **Status:** Done 2026-11-30 - a pack per bucket,
compiled in, checked at start-up; each call records its pack · **Deploy note:**
additive - "a call she took has its key" is B13's, the old code writing none.

## Build

- The three files move to `backend/src/ai/knowledge/antibiotics/` - unchanged.
- `ai/knowledge.ts`:
  - `PACKS` - a registry, key to the statically imported files;
  - `loadPacks()` - checks every pack with today's `checkKnowledge` at start-up and
    throws on the first broken one, naming the pack;
  - `pack(key)`.
- **Migration:** `buckets.knowledge_key TEXT` (antibiotics `antibiotics`) - empty
  means the bucket has no Seri pack yet, as a new bucket does until B49; its Seri
  cannot be switched on (B35's route and command refuse with `no_pack`);
  `calls.ai_knowledge_key`, with a check beside `calls_ai_started_with_version`: a call
  Seri took records both key and version.
- `api/index.ts`: at start-up, every bucket's `knowledge_key` that is set must be in
  `PACKS`, or the API refuses to start, naming the bucket.
- `ai/relay-store.ts`, `startAiCall`: saves the key with the version. The relay still
  uses the antibiotics pack for every call until B40.

## Done when

- [x] `src/ai/knowledge.test.ts`: every registered pack passes; a broken pack refused
      with its name; a duplicate key refused.
- [x] A test of the start-up check: a bucket whose key has no pack stops the start.
- [x] `scripts/ai-agent-live-check.ts`: a call records its pack's key and version;
      ~~the check refuses one without the key~~ - B13's (As built); a key on a call she
      never took is refused.
- [x] `npm run e2e` passes.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-KNOWLEDGE.md` (packs), `docs/AI-AGENT.md`, `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/BUCKETS.md` (decision 7: built).

## Not in this ticket

The campaign's words in the pack (B37); a call using its bucket's pack (B40).

## As built

- **The registry** (`ai/knowledge.ts`): `PACKS`, a list of key and files, so a key used
  twice can be refused; `checkPacks` checks each in order and throws `KnowledgeError`
  naming the first broken pack, with its every problem; `loadPacks`, `pack(key)`,
  `packKeys`. `Knowledge` carries its `key`. `loadKnowledge()` stays, as antibiotics'
  pack - the one every call uses until B40 - so the tests and evals read it unchanged.
- **The files** moved to `knowledge/antibiotics/` unchanged, version
  `approved-2026-11-23`; the review notes' path to one of them updated. The production
  image built and looked into: `dist/ai/knowledge/antibiotics/` holds the three, and
  `loadPacks` there finds `antibiotics`.
- **The start-up check:** every pack checked, then every bucket's `knowledge_key`
  against the registry (`unknownPacks`, pure; `bucketPackKeys`). The api now makes its
  server first and listens only after that check - it was listening the moment the
  module loaded. A bucket naming a missing pack: `api.refused_start`,
  `ai_pack_unknown`, `bucketId` and `pack` - not `knowledgeKey`, which the log would
  redact - and exit 1. The database not answering: `api.packs_unchecked`, and it starts
  as before, so a moment's database trouble never keeps the api down. Proved by
  starting the api against a scratch database three ways: as it is (health 200), a
  bucket naming `weightloss` (refused, exit 1, not listening), the database
  unreachable (warned, started).
- **Migration 037:** `buckets.knowledge_key` (antibiotics `antibiotics`,
  `buckets_knowledge_key_shape`); `calls.ai_knowledge_key`, `antibiotics` on every call
  she took, and only on such a call (`calls_ai_key_only_when_started`). **Built
  differently:** "a call she took has its key" is not required here - the code before
  037, running while it deploys, starts her calls with a version and no key; B13 fills
  those in and adds the check.
- **`startAiCall`** saves the key with the version; `ai_agent.started` keeps both.
- **Built beyond the ticket:** Seri counts as someone to answer only for a bucket with
  a pack - the dialler (`callableBucketSql`) and the lock (`no_caller`). Since B53 a
  bucket with no script was callable with Seri on; without a pack she would have
  spoken for it with antibiotics' knowledge.
- **Counts:** jest 2047 to 2055 (`knowledge.test.ts` 18 to 25, the relay's 50 to 51);
  `ai-agent-live-check` 136 to 138; `auto-dial-live-check` 104 to 105;
  `auto-calls-live-check` 165 to 166; `packs-upgrade-check` 9, new.
- **Seen failing first:** thirteen breaks, each failing a test - a key twice, or not
  written as one, let through; a broken pack let through; every bucket's pack taken as
  known; an unknown pack answered with antibiotics'; every pack keyed antibiotics; the
  key not saved; the relay naming antibiotics whatever its pack; Seri calling a bucket
  with no pack, in the dialler or under the lock; 037 leaving antibiotics with no
  pack, giving her calls no key, or letting a key on a call she never took.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
