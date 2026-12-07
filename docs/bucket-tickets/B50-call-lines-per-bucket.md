# B50 · The call lines per bucket

**Goal:** each bucket's voicemail message, link text and stop line and words live on
the bucket, read by Seri and by antibiotics' robot script alike - so a bucket with no
robot script still has them.

**Why:** Jeel, 2026-11-27: new buckets have no robot script. Today those lines are
columns of `call_scripts` (`voicemail_body`, `link_text`, `opt_out_body`,
`opt_out_words`, migration 015), and Seri borrows them from the script
(`BUCKETS.md`, "Seri with several buckets"). Without a script they would have nowhere
to live.

**Depends on:** B07, B18, B34 · **Size:** M · **Status:** Done 2026-11-30 - each call's
stop line and words, voicemail and link text its bucket's; Seri on standing for a script
split off to B53 · **Deploy note:** additive - the script's copy of the four kept for the
old code while 035 deploys; B13 drops it.

## Build

- **Migration:** on `buckets`, `voicemail_body` (with its `{callback_number}`),
  `link_text`, `opt_out_body` and `opt_out_words TEXT[]`, all `NOT NULL`;
  antibiotics' copied from its call script, then the four columns dropped from
  `call_scripts` - a guard first: it stops unless the copies equal them (each fact in
  one place). The checks 015 has on them move with them.
- Every reader moves to the bucket's lines (`grep` the four names):
  - the robot's TwiML and webhooks - the voicemail line (`voicemailLine`,
    `actOnVerdict`), the stop words and line (`/auto/gather`);
  - Seri's relay - `callSettings` (`backend/src/ai/relay-store.ts`), her stop line and
    words;
  - the link text after a call (`sendCallLinkText`, `backend/src/db/lead-texts.ts`);
  - Admin > Configuration.
- `CallScript` (`backend/src/core/call-script.ts`) no longer carries the four; the
  call's bucket supplies them.
- ~~**Seri on stands for a script**~~ (moved here from B34, then to B53 - As built).

## Done when

- [x] `scripts/call-lines-upgrade-check.ts` (B03): antibiotics' four lines copied word
      for word; ~~the columns gone from `call_scripts`~~ the columns kept (As built);
      the migration stops when a bucket has no script to copy from.
- [x] `scripts/call-script-live-check.ts` and `scripts/lead-texts-live-check.ts`: the
      lines read from the bucket; the guards hold.
- [x] `src/api/__tests__/auto-call-webhooks.test.ts`, `src/ai/relay.test.ts`: the
      voicemail line, the stop line and words come from the call's bucket.
- [x] `npm run e2e` passes - antibiotics' words unchanged.
- [ ] ~~`scripts/auto-dial-live-check.ts`: a bucket with its calls on, no script and
      Seri on - picked; Seri off - none (from B34).~~ B53.
- [ ] ~~`scripts/auto-calls-live-check.ts`: `no_caller` refused under the lock,
      recorded; a script-less bucket placed with Seri on.~~ B53.

## Tests

The upgrade check, the live checks, the unit tests, the e2e.

## Docs to update in the same commit

`docs/AUTO-CALL-SCRIPT.md` ("The script", "Voicemail"), `docs/AI-AGENT.md`,
`docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

Each new bucket's own lines - written by its migration (B47, B49).

## As built

- **The script's copy of the four stays.** Phase 8 ships in one deploy (Jeel,
  2026-11-30), and the code running between `migrate` and `up` reads them on every
  robot webhook: dropped in 035, a call in those minutes would fail. Nothing reads
  them once the new code runs; B13 drops them, stopping unless each still equals its
  bucket's - as B33's settings row.
- **"Seri on stands for a script" is B53, not here.** Moved into B50 from B34; building
  it showed her call takes more from the script than these four - her transfer's hold,
  next in line, place in line and busy lines, the voice they are said in, the offer the
  ring shows, and the script as her backup. So B53 moves those and lets Seri on stand
  for a script; B51 follows it. Until then a bucket is called only with a script (B34).
- **035** copies each bucket's four from its own active script and stops, changing
  nothing, if a bucket has none - a guard on what would otherwise be left empty. Its
  upgrade check also proves an inactive script is never the source.
- **`CallLines`** (`core/call-script.ts`): the four, out of `CallScript`. Read for a
  call through its conversation (`loadCallLines`), for a bucket (`loadBucketLines`),
  and by the link text (`sendCallLinkText`) and Admin's Call script card.
- **The webhooks** load the lines with the script where a route needs them - the
  answer, an answer heard, Seri failing to the script, a voicemail. A route whose
  lines cannot be found hangs up as with no script (`auto_call.no_script`). The busy
  and missed-transfer lines listen for nothing, so they need none: `endTwiml`.
- **Seri's relay** reads her stop line and words from `CallSettings.lines`; it still
  closes with `no_script` when the bucket has no script - her backup, until B53.
- **The link** is texted for a call whose bucket's script was switched off meanwhile:
  the lead said yes to it, and the words are the bucket's.
- **Fixtures:** `ANTIBIOTICS_LINES` beside `ANTIBIOTICS_CALL`, held to the database by
  `call-script-live-check`. `bucketInsertSql` gives a bucket its lines; the B34 upgrade
  check now writes its buckets out itself, as it should have - `bucketInsertSql` is the
  database as it is now.
- **Counts:** jest 2020 to 2030; `auto-calls-live-check` 158 to 162;
  `call-script-live-check` 39 to 42; `lead-texts-live-check` 28 to 29;
  `call-lines-upgrade-check` 10, new; the webhook route test 134 to 141.
- **Seen failing first:** twelve breaks, each failing a check - a call's lines always
  antibiotics'; lines for a call that is not the robot's; a bucket's lines the first
  bucket's; the link from the script; Seri's lines antibiotics'; no stop words heard;
  the stop line not the bucket's; the hints without the stop words; the voicemail not
  the bucket's; Admin's stop line not the bucket's; 035 copying from a script not
  active; 035 without its guard.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
