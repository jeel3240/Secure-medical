# B35 · Seri's switch per bucket

**Goal:** Seri is switched on and off per bucket; a call goes to her only when its own
bucket's switch is on.

**Why:** `BUCKETS.md`, "Seri with several buckets": each bucket has its own Seri
switch; a new bucket's Seri is switched on only after its answers pass testing. Today
it is one `settings.ai_agent` row, read by `/auto/answer` (`ai/answer.ts`), the
dialler's gate (`worker/index.ts`), Admin and the command.

**Depends on:** B15, A22 · **Size:** M · **Status:** Done 2026-12-02 · **Deploy note:** the code reads a column its migration
adds - B02 is in, so 039 runs before the new code starts; Seri is not switched during
that deploy, and the command names the bucket from then on (`DEPLOY.md`).

## Build

- **Migration:** `buckets.ai_agent_on BOOLEAN NOT NULL DEFAULT false`; antibiotics'
  copied from `settings.ai_agent` (`on` is true); the `ai_agent` settings row deleted -
  a guard first: it stops unless the copy matches.
- `backend/src/ai/settings.ts`: `readAiAgentSwitch(bucketId)`,
  `readAiAgentOn(bucketId)` (the switch and the key), `switchAiAgent(pool, bucketId,
  to, by)` - `ai_agent.switched`'s `detail` gains `bucketId`.
- `backend/src/ai/answer.ts`, `seriGreeting`: the answered call's bucket's switch.
- The dialler's gate (`worker/index.ts`, `worker/auto-calls.ts`): Seri's readiness
  asked per bucket that has her on - B41 makes her health per bucket; here only the
  switch.
- On a bucket with no robot script, Seri off means no calls at all (B34): the confirm
  dialog and the command both say so.
- `backend/src/cli/ai-agent.ts`: `npm run ai-agent -- <bucket key> on|off`; an unknown
  key lists the buckets.
- `backend/src/api/admin/config.ts`: `POST /buckets/:key/ai-agent` in place of
  `POST /ai-agent`, the same refusals (`no_key`), and `no_pack` for a bucket with no
  knowledge pack once B36 is in; `frontend/src/api/admin.ts` and the Seri card call it
  for the picked bucket.

## Done when

- [x] `scripts/ai-agent-live-check.ts`: two buckets, Seri on in one - an answered call
      in that bucket goes to her, in the other to the script.
- [x] `scripts/ai-switch-upgrade-check.ts` (B03): `on` and `off` copied; the row gone;
      a mismatch stops the migration.
- [x] `src/ai/settings.test.ts`, `src/api/__tests__/admin-screens.test.ts`,
      `auto-call-webhooks.test.ts`, `frontend/src/pages/admin/ConfigSeri.test.tsx`:
      per bucket.
- [x] `scripts/activity-live-check.ts`: `bucketId` in the record.
- [x] `npm run e2e`: Seri's steps pass with the antibiotics switch.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` (section 7, the switch), `docs/ADMIN.md`, `docs/AUDIT.md`,
`docs/DEPLOY.md` ("Seri, the AI agent": the command now takes a bucket), `docs/SCHEMA.md`, `docs/WORKFLOW.md` ("Where the files stand"), `docs/BUCKETS.md`.

## Not in this ticket

Her knowledge per bucket (B36-B40); her health per bucket (B41).

## As built

- **Built before A22's last step** - Jeel, 2026-12-02: Seri is live on production;
  her first real calls are not yet seen, as no new leads are arriving for now. Nothing
  here reaches production before the Phase 8 deploy.
- **Migration 039**: `buckets.ai_agent_on BOOLEAN NOT NULL DEFAULT false`; antibiotics
  takes `settings.ai_agent` - on only when it says exactly `on`, as the code read it;
  every other bucket off. It stops with no antibiotics bucket, or when the copy is not
  the row's.
- **Built differently - the settings row kept.** The ticket deleted it in 039. The old
  code still runs while 039 migrates (B02's order), reading and writing that row, so
  deleting it would switch Seri off for those minutes - as 033 kept
  `message_missed_call`, the row stays, unread by the new code, and B13 deletes it,
  with no check against the bucket's: the new code never writes the row, so the two
  may rightly differ, and 039's copy and the activity log keep everything. B13's
  ticket now says so, and depends on B35. A switch made through the old code between
  039 and `up` is not carried over: `DEPLOY.md` says not to switch her during that
  deploy.
- **The answered call** (`seriGreeting`): the call's bucket's switch - its
  conversation's - read in the one query with the lead's name and the pack
  (`callAiAgentOnSql`), then the key (`onWithKey`). Off for its bucket, the script.
- **The dialler**: `callableBucketSql` asks `b.ai_agent_on` beside the pack, so a
  bucket with no script is called only with her on for it; `startAutomatedCall`
  asks it again under the lead's lock (`conversationSeriOnSql`, in place of
  `conversationHasPackSql`). The flag the worker passes down, still `seriOn`, now
  means only that she can be reached - her key, and OpenAI answering; the worker
  reads it as on in any bucket (`readAiAgentOnAnywhere`), which also decides whether
  OpenAI is asked. While OpenAI is down every bucket waits, as before - B41's.
- **Built differently - the names in `ai/settings.ts`**: `onWithKey` (an on switch
  followed only with the key), `readAiAgentOnAnywhere`, `parseSwitchArgs` (`<bucket
  key> on|off`, the key in lower case), `switchRefusal(to, key, packed)`,
  `switchAiAgent(pool, bucketId, to, by)` - null for no such bucket, the bucket's row
  locked in place of the advisory lock. The ticket's `readAiAgentSwitch(bucketId)` and
  `readAiAgentOn(bucketId)` were not needed: each reader reads the switch with what it
  already asks.
- **The record**: `ai_agent.switched` with `bucketId`, and `from`/`to` still `on` or
  `off`, so a search over the action reads one way before and after.
- **The command**: `npm run ai-agent -- <bucket key> on|off`; the old one-word form
  is refused with the usage; an unknown key lists the buckets with Seri's state and
  whether each has a pack; on is refused without the key or the pack; switching off a
  bucket with no script says none of its leads is called. Tried on a scratch
  database: every case, and exit 1 on every refusal.
- **The route**: `POST /api/admin/config/buckets/:key/ai-agent`, the key in any case;
  `404 not_found` for no such bucket, `409 no_key`, `409 no_pack`; the old route gone.
  Admin > Configuration's `aiAgent` names the shown bucket and says whether it has a
  pack and a script; the card says what follows for each, the switch-off dialog for a
  bucket with no script that its leads stop being called, and Switch on cannot be
  pressed without the pack.
- **Built beyond the ticket**: `frontend/src/api/admin.test.ts` - nothing checked the
  address the card posts to; Admin > Configuration's pack and script fields and
  `readAiAgentOnAnywhere` against a real Postgres.
- **A22's status**: live, her first real calls not yet seen; the bucket tracker's B41
  and B51 no longer wait on it.
- **Counts:** `ai-switch-upgrade-check` new, 15; `activity-live-check` 72 to 79;
  `admin-live-check` 95 to 98; `ai-agent-live-check` 149 to 153; `auto-dial-live-check`
  105 to 107; `auto-calls-live-check` 166 to 168; `settings.test.ts` 8 to 9; the
  admin-screens route test 53 to 59; jest 2186 to 2193; `ConfigSeri.test.tsx` 7 to 10;
  `api/admin.test.ts` new, 2; vitest 524 to 529. Every live and upgrade check, 36,
  passes; the e2e 144 of 144, Seri's steps on antibiotics' switch; the Docker build,
  039 in the image.
- **Seen failing first:** 27 breaks, each failing a check - a bucket with no script
  called with her off for it; her switch for the bucket, or her reachability, not read
  as a call is placed; the answered call ignoring its bucket's switch, reading any
  bucket's, or not reading it with the call; on anywhere read as antibiotics only; on
  without a key followed; a switch written to every bucket, or recorded without its
  bucket; no pack let through, by the rule or the route; the one-word command taken;
  an unknown bucket taken for the first; the key taken only as typed; 039 copying any
  value as on, without its guard, or deleting the settings row; Configuration reading
  the old row, or always saying a pack, or a script; the card silent on no pack or no
  script, switching no bucket, or its dialog silent on no script; the request to the
  old address, or with its key unescaped.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
