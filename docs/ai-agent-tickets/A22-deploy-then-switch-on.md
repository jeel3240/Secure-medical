# A22 · Deploy, then switch on

**Goal:** Seri goes live on every call.

**Why:** The last step.

**Depends on:** A34 · **Size:** S · **Status:** In progress - deployed 2026-11-24 with Seri off (PR #31, migrations 022-024); live since (Jeel, 2026-12-02), her first real calls not yet seen - no new leads are arriving for now

## Build

The steps are `docs/DEPLOY.md`'s, "Seri, the AI agent" - every command with
both `-f` files, as production runs:

- Merge `dev` into `main`. Deploy after 5 PM Arizona time, when the robot is
  not calling.
- Put `OPENAI_API_KEY` in the server's `.env` first, so the `up -d --build`
  recreates the api and the worker with it. Added later, recreate both with
  `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d api worker`
  - a `restart` keeps the old environment.
- Pull, `up -d --build`, then **`npm run migrate` straight after the `up`**
  (022, 023 and 024): until they have run, the lead page, its timeline and My
  Callbacks read columns that are not there yet. None changes an existing
  row; 023 (A15) adds `callbacks.note`, Seri's one-line reason on a call back
  she books, and one call back per call; 024 (A31) `call_ai_turns.data`, the
  brain's record of each reply. *(Said "022 and 023" until 2026-11-24.)*
- The Caddyfile this deploy changes reaches Caddy by itself: since review Q11
  (2026-11-23) it is `caddy/Caddyfile`, its folder mounted and watched, and the
  `up` recreates the caddy container once, as its compose settings changed
  (`docs/WORKFLOW.md`). *Before: recreate Caddy by hand after the `up`.* It
  holds Seri's reconnect while the api restarts, so a call with her lives
  through a deploy (`docs/AI-AGENT.md` section 2, "When the line drops").
- `ai_agent` stays `off` (022 seeds it): calls go on exactly as today, the
  script from its first question.
- Next calling day, switch her on - no restart, recorded in the activity log,
  refused without the key: the Seri card on Admin > Configuration's Calls tab
  (since 2026-11-24), or
  `docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run ai-agent -- on`
- Watch the first calls: each lead's timeline shows her conversation under the
  call (A19), and the logs are in CloudWatch, log group `/leads-app`, streams
  `api` and `worker` - `ai_relay.*`, `auto_call.ai_after`, `auto_call.dial`
  (`docs/LOGGING.md`). The words are only in `call_ai_turns`, never the logs.
- Off again at any time with `-- off`: a call already with her finishes; the
  next call gets the script.

## Progress

- **Deployed, 2026-11-24, with Seri off.** `dev` into `main` through PR #31 - every fix of the review (`docs/REVIEW-2026-11-22.md`) and her switch on Admin > Configuration with it. On the server: `OPENAI_API_KEY` in `.env`, `up -d --build` - Caddy and the worker recreated, Caddy by itself as its settings changed - and the migrations: 022, 023 and 024 applied at 23:29 UTC (4:29 PM Arizona time), read back from `schema_migrations`.
- **Live** (Jeel, 2026-12-02). Her first real calls are not yet seen: no new leads are arriving for now. The bucket tickets that waited on this - B35, B41, B51 - go ahead meanwhile (Jeel, the same day).
- **Next:** her first real calls watched, once leads arrive again. After the Phase 8 deploy her switch names the bucket: `npm run ai-agent -- antibiotics on` (B35, `DEPLOY.md`).

## Done when

- [ ] Deployed with Seri off and nothing changed; then on, and the first real Seri calls look right.

## Tests

- -

## Docs to update in the same commit

- `docs/WORKFLOW.md` deploy notes; `docs/AI-AGENT.md` status line.

Design: `docs/AI-AGENT.md`. All AI code in `backend/src/ai/`. One PR into `dev`.
