# B58 · One switch for a bucket's calls

**Goal:** each bucket has one switch for its calls, **Calls** - on, Seri calls its
leads; off, nobody does - in place of two, Calls and Seri.

**Why:** since B54 every call is Seri's, so both switches had to be on for one call,
and either off stopped them all: two switches for one thing. Jeel, 2026-12-06: "call
happen means seri used" - one switch, with proper code and structure. Raised by B57,
which had left it out.

**Depends on:** B34, B35, B54, B57 · **Size:** M · **Status:** Done 2026-12-06 ·
**Deploy note:** ships with B46, the Phase 8 deploy. Migration 044 drops
`buckets.ai_agent_on` in the deploy that adds it (039): production's running code has
never read it - it reads `settings.ai_agent`, kept until B13 - so nothing that runs
loses a column. Not switched during that deploy (`DEPLOY.md`).

## Build

- `backend/src/db/migrations/044_one_calls_switch.sql`: each bucket's two switches as
  they stand kept in the activity log first, `bucket.switches_joined`, the system's,
  one row per bucket; then calls on only where both were on - nothing off is switched
  on; then `ai_agent_on` dropped. `calls_since` left as it was.
- `backend/src/db/buckets.ts`: `SERI_CALLS_BUCKET_SQL` - calls on with a knowledge
  pack - the one rule for which buckets' calls are hers; `callCallsOnSql` and
  `conversationPackedSql` in place of `callAiAgentOnSql` and `conversationSeriOnSql`;
  `listBuckets` without her switch.
- `backend/src/ai/settings.ts`: `onWithKey`, `readSeriCallsAnywhere`,
  `seriBucketIds` - her switch, its command's arguments and its changing gone.
- The readers: `ai/answer.ts` (`seriGreeting`), `db/auto-dial.ts`
  (`callableBucketSql`), `db/auto-calls.ts` (`startAutomatedCall`'s `no_caller`:
  no pack or not reachable), `worker/index.ts`.
- `backend/src/core/bucket-args.ts`: `callsRefusal` and `callsRefusalText` - on
  refused without `OPENAI_API_KEY` or a knowledge pack, by the command and the
  website alike, as her own switch was.
- `backend/src/cli/bucket.ts` refuses so; `backend/src/cli/ai-agent.ts` and its two
  `package.json` scripts removed.
- `backend/src/api/admin/config.ts`: `/buckets/:key/ai-agent` removed; the calls
  route refuses `no_key` too. `db/admin-config.ts`: `calls` - on, the key set, the
  pack - in place of `aiAgent`.
- `backend/src/core/activity.ts`: `bucket.switches_joined`; `ai_agent.switched` no
  longer written.
- Frontend: `api/admin.ts` without `setAiAgent`; `ConfigPage.tsx` without the Seri
  card and `seriState` - `callsState` says the key and the pack; the subtitle "its
  texts and its calls".

## Done when

- [x] `one-calls-switch-upgrade-check`: over 043's shape, the four ways the two can
      stand, a bucket each - calls on only where both were; each bucket's record,
      the system's, and nothing else written; the column gone; every other column,
      `calls_since` too, as it was.
- [x] Unit and route tests: `settings.test.ts`, `bucket-args.test.ts` (the refusal
      and its words), `admin-screens.test.ts` (her route 404, `no_key`, off without
      the key), `auto-call-webhooks.test.ts` (the answered call reads `calls_on`,
      never `ai_agent_on`); frontend `ConfigSwitches.test.tsx`,
      `ConfigBucketPicker.test.tsx` (was `ConfigSeri.test.tsx`), `admin.test.ts`.
- [x] Every live and upgrade check (`scripts/live-checks.sh`), the end-to-end script
      (`npm run e2e`), backend and frontend tests, lint, types and build;
      `docker compose build api worker`.
- [x] On the laptop's database, migrated to 044: antibiotics' calls kept on, the
      test bucket's off, one record each; the command refusing on without the key
      and saying "already on" for antibiotics, nothing changed. A real call on the
      dev number not needed (Jeel, 2026-12-06): B45 walked Seri's real calls, and
      B58 changes only which switch is read - proved by the checks and the e2e. The
      first real call after B46 shows it on production.

## Tests

The upgrade check proves the join on a database in production's shape; the live
checks prove each reader against Postgres - the dialler and the lock refusing
`bucket_off` with calls off and `no_caller` with no pack (`auto-dial-live-check`,
`auto-calls-live-check`), each call its own bucket's switch (`ai-agent-live-check`),
the switch recorded from the command and the website (`activity-live-check`); the
end-to-end script switches her calls with `switchCalls`, as the command does.

## Docs to update in the same commit

`AI-AGENT.md` (section 7), `AUTO-CALLS.md`, `ADMIN.md`, `BUCKETS.md`, `SCHEMA.md`,
`AUDIT.md`, `LOGGING.md`, `DEPLOY.md`, `ENVIRONMENT.md`, `RUNNING.md`, `TESTING.md`,
`ADD-A-BUCKET.md`, `AI-KNOWLEDGE.md`, `CALLBACKS.md`, `FRONTEND.md`,
`FRONTEND-STYLE.md`, `WORKFLOW.md` (044; the next is 045), `README.md`, `CLAUDE.md`,
the template `templates/BUCKET-MIGRATION.sql`, this ticket and the tracker. The
tickets and reviews before it stay as they were written.

## Not in this ticket

- `settings.ai_agent`: unread since B35, kept for the code running during the
  deploy; B13 deletes it.
- The rows `ai_agent.switched` wrote: kept, as every record is.

## As built

- **The command refuses too.** B34's command switched calls on with no pack and only
  said so, since Seri's switch could follow; with one switch, on could call nobody,
  so it refuses as the website does and as her own command did - one refusal
  (`callsRefusal`) and one wording (`callsRefusalText`) for both.
- **`poller-live-check` read the switch-over's records as `bucket.switch%`**, which
  caught 044's `bucket.switches_joined` on every fresh database: it names its two
  actions now.
- **A fresh database's antibiotics' calls are off after 044**, as 039 leaves her off
  there: the checks turn them on with `callsOnFor` (was `seriOnFor`). On production
  she is on, so antibiotics' calls stay on.

---

Design: `docs/AI-AGENT.md`, section 7. Tracker: [`README.md`](README.md). One branch
off `dev`, merged `--no-ff`, code, tests and docs in one commit.
