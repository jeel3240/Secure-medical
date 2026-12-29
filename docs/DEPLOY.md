# Deploying and running the server

Use this on the server: deploying `main`, the images it builds, the first account,
pointing Twilio at it, the switches for the robot's calls and for Seri, resending
first texts after an outage, reading the logs, and what to do when something goes
wrong. Only Jeel deploys; a developer never touches EC2, RDS or the client's
accounts. Getting a change onto `main` is `WORKFLOW.md`.

## Before you start

- **What is deployed is `main`**, merged from `dev` by Jeel (`WORKFLOW.md`).
  Production runs whatever `main` holds; "Where the files stand" in `WORKFLOW.md`
  says which migrations it has.
- **Every production command names both compose files** - `docker compose -f
  docker-compose.yml -f docker-compose.prod.yml ...` - as written below.
  `docker-compose.prod.yml` is laid over the first: RDS in place of the local
  postgres, no ports open but Caddy's, the `production` image, the `awslogs` log
  driver, and the `caddy` service.
- **The server's `.env` holds the real credentials**, and no committed file does.
  Every variable is in `ENVIRONMENT.md`.
- **Deploy after 5 PM Arizona time**, when the robot is not calling: a call with
  Seri is picked back up across an api restart ("Deploying"), but Caddy itself
  restarting is untested.

## Deploying

```bash
ssh <ec2>
cd /opt/secure-medical
git pull
docker compose -f docker-compose.yml -f docker-compose.prod.yml build
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm api npm run migrate
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

1. **Build every image.** `build` with no service named builds the three that have
   a build: the api's and the worker's (`backend/Dockerfile`, its `production`
   stage) and Caddy's, which holds the built frontend - `frontend/Dockerfile`
   compiles the React app and copies it into the Caddy image, so the server needs
   no Node install. Nothing that is running changes yet.
2. **Migrate with the new image, while the old code still runs.** `run --rm api`
   starts a one-off container from the api image just built, runs `npm run
   migrate` against the database, and removes itself; the running api and worker
   are not touched. It applies, in order, whatever the database has not run -
   nothing, when the deploy brings no new file.
   **If it fails, stop there.** Each file runs in its own transaction, so the one
   that failed left nothing behind, and the old code goes on running against a
   database it knows. Fix the migration in a new commit and deploy again; never
   run `up` after a failed migration.
3. **Start the new code.** `up -d` recreates each container whose image or
   settings changed - the api and the worker, Caddy when the frontend or its
   settings changed - and leaves the rest running.
4. **Check `docker compose -f docker-compose.yml -f docker-compose.prod.yml ps`**
   after a deploy that changes the log settings: a missing CloudWatch permission
   stops a container starting ("Logs", below).
5. **Calling:** on the first deploy with calling, and whenever `PUBLIC_URL` or a
   Twilio setting changes, run `twilio:configure` last ("Pointing Twilio at the
   server").

### Why the migrations go first

New code that reads what a migration adds fails until that migration has run. Run
the other way round - the new code started, then the migrations - a robot call's
`/auto/*` webhook or Seri's greeting that read a new column would answer 500 for
the seconds between, and signing in would fail if `users` gained a column the
code reads. Running the migrations first is safe only because every migration is
written to suit the old code still running - `WORKFLOW.md`, "Migrations", says how.

### The deploy after Phase 8's

It brings migrations 045 (B13), which removes what Phase 8 kept for the code it
replaced, and 046 (B55), which deletes the old poller's checkpoint; the switch-over's
code and `EZT_GROUP` go with it, and a Closed needs its reason (B52) (`WORKFLOW.md`,
"Where the files stand"). Deploy it only once the switch-over is done - its
`bucket.switched_over` in the activity log and antibiotics' main group empty of
contacts from before - in the usual order. Each migration checks first and **stops,
changing nothing, naming what it found**: 045 where an old copy differs from its new
home, 046 while a switch-over is unfinished or no record keeps the checkpoint. Then
stop there, as for any failed migration, and say what it named.

**After it, remove `EZT_GROUP` from the server's `.env`.** Nothing reads it, and the
compose file no longer passes it to the worker; left there it does nothing.

The same deploy brings the dashboard (`DASHBOARD.md`): no migration and nothing to
run - after `up`, every signed-in person sees Dashboard in the top menu.

**Done 2026-12-12** (Jeel): deployed after the switch-over finished, the dashboard
live, `EZT_GROUP` out of the server's `.env` the same day.

**For the minute between `migrate` and `up`,** the old worker's intake still writes
the four lead columns 045 removed: a contact arriving then fails to be taken in
(`poll.contact_failed`), stays in its bucket's main group, and is taken in by the
new worker's first read, a minute late. Nothing is lost. There is no way back past
045: the columns are gone.

### Phase 9's deploy

It brings the call lists (`CALL-LISTS.md`, C01-C29) whole: migrations 047 (the
lists' tables and their two settings), 048 (a call for a list customer), 049 (a
customer's details and texts), 050 (the buckets' voice, Leda) and 051 (list calls
switched on); the Lists pages, the form page at `/f/<code>`, and list calls in the
worker's look. Deploy it in the usual order, after 5 PM Arizona time. **Nothing is
run by hand**:

- 047 to 050 only add, or change what the old code reads the same way: for the
  minute between `migrate` and `up` the old code runs on, its calls' own lines
  already in Leda's voice.
- 051 turns the server's switch (`call_lists_on`) on and records it,
  `list_calls.switched`. Nothing is called by it alone: a list is called only once
  someone uploads it and presses Start.
- No new setting in the server's `.env`: the form's link starts with `PUBLIC_URL`,
  where Caddy serves both the page and the api, so `FORM_PUBLIC_URL` stays empty
  (`ENVIRONMENT.md`). No `twilio:configure`: a list call's webhooks are named on
  each call the worker places, as the robot's are.

After `up`, everyone signed in sees **Lists** in the top menu.

**What to watch** with the first real list (C29's *Done when*), in the logs
("Logs", below):

- each look with a list calling: Seri's leads placed first, list calls after,
  `auto_call.placed` with `listCustomerId`;
- the first list call's answer, key and end - `list_call.key`, then its try
  settled, `list_customer.settled` in the activity log;
- a 2: `list_text.sent`, and the form saved, `list_form.saved`;
- a 1: `auto_call.transferred` with `listCustomerId`, the rep's page opened on the
  customer;
- the three lines C28 could not walk: a voicemail greeting that stays silent, a 1
  while every rep is on a call (the hold line, then rung), a lead due for Seri
  beside a list (hers placed first) - and how long a voicemail's first words take
  to stop without a tunnel in between;
- the first list's results file opened in a spreadsheet app.

**To stop list calls:** **Pause** on a list stops it at once, for anyone signed in,
whatever the switch says. To switch list calls off on the server - no list started
or resumed, none called - a new migration sets `call_lists_on` to `'false'` the way
051 set it on, recorded the same way, and deploys as any other.

### Phase 10's deploy

Run by 2026-12-24 - seen on production: a list customer's call back, and the
Missed calls card.

It brings Phase 10 (`PAY-PER-CALL.md`, E02-E11): migrations 052 (the `called_in`
conversation), 053 (a call-list customer's call back), 054 (a rep's call to a list
customer) and 055 (the Missed calls card's index), and the code that answers anyone
who rings (480) 470-8259. Deploy it in the usual order, after 5 PM Arizona time. If
Phase 9's deploy has not run by then, this one brings it too: `migrate` applies 047
to 055 in order, and both sections' checks follow. **Nothing is run by hand, and
nothing is set**:

- 052 and 053 only widen checks, 054 drops one and 055 adds an index: for the
  minute between `migrate` and `up` the old code runs on, never writing what they
  allow.
- No new setting in the server's `.env`, and no `twilio:configure`: the number is
  the one it already answers. Phase 10 had a `TWILIO_PAY_PER_CALL_NUMBERS` setting
  for one day, on `dev` only (E01, removed in E08); nothing to remove from the server.
- From `up`, someone we hold no lead for who rings the number is made a lead and
  rings everyone free; a call-list customer ringing back rings everyone free as
  theirs. Both need someone with "Taking calls" on. A call-list customer's call back
  nobody took shows on the Queue page's Missed calls card until someone gets back to
  them; their page has Call.

After `up`, **one test call** (E07's last *Done when*), with someone on "Taking
calls":

- from a phone that is no lead and in no list: the card says **New caller**; Accept
  opens a lead with Source "Called in"; Edit takes a name. In the logs ("Logs",
  below) `call.incoming` with `ring: 'group'`; in the activity log `call.incoming`
  with `newLead: true`.
- Then decide what that lead is - closed, or kept: it is a real lead from then.

**What to watch** with the first real callers: wrong numbers and spam are made leads
too - one number cannot tell them apart (`PAY-PER-CALL.md`, "Not done"); Admin >
Leads' Source filter, "Called in", lists every one. A missed new caller is first in
the queue, tagged Missed call, and texted the bucket's missed-call text.

### E12's deploy

It brings E12 (`PAY-PER-CALL.md`): a call to us that nobody took is `missed` however
it ended - a caller who hung up during the recording notice, before anything rang,
had been saved `answered` 15 minutes on - and migration 056, which puts right the
ones already saved so. The usual order, after 5 PM Arizona time. **Nothing is run
by hand, and nothing is set.**

- 056 turns every inbound call saved `answered` with no agent into `missed`, no talk
  time, each with a `call.outcome_corrected` record keeping what it was. It sends
  nothing for them - no text, no callback, days late. For the minute between
  `migrate` and `up` the old code runs on.
- From `up`, the left-open sweep looks every minute, and asks about a call to us
  two minutes after it started: `call.closed_late` lines for calls nobody took
  ("Logs", below), each ended as missed - a lead texted its missed-call text two or
  three minutes late, a list customer on the Missed calls card.

**After `up`:** the list customer's call back of 2026-12-23 that showed as answered
is on the Queue page's Missed calls card, unless someone has got back to them
since. One test, any time: call our number from a phone in a call list and hang up
during the recording notice - in two or three minutes they are on the card.

### Phase 11's deploy

It brings Phase 11 (`MISSED-CALLS.md`, F01-F48): migrations 057 to 066, and the code
with which Seri answers a call nobody takes, books the caller's time, and calls back
the next calling day whoever hung up before giving one; texts go only to leads from
EZ Texting. Production held 001-055 before E12's deploy: if it has not run, this one brings 056
too - `migrate` applies them in order, and E12's checks follow. Deploy it in the usual
order, after 5 PM Arizona time. **Nothing is run by hand, and nothing is set**: no
new setting in the server's `.env` - `OPENAI_API_KEY`, `AUTO_CALLS` and `PUBLIC_URL`
are there for Seri's own calls already - and no `twilio:configure`: the number still
answers at `/incoming`, and Seri's new routes (`/incoming/seri-after`,
`/incoming/seri-back`) are named in each call's TwiML.

**The migrations**, each safe for the minute the old code runs on between `migrate`
and `up`:

- 057 (F01) fills in the permissions list for everything already held - every
  arrival, list customer and 2 pressed. The old code never reads it. What the old
  code takes in between `migrate` and `up` - a lead, a caller, an upload, a 2 - has
  no grant from it; the new worker writes those at its first cycle, dated by their
  events (F30, `PERMISSIONS.md`, "Caught up"), and logs `permission.caught_up` once.
- 058 (F06) widens the switch's reasons by `missed_ring`.
- 059 (F07) only adds columns and widens checks on `calls`.
- 060 (F08) lets a callback name a list customer.
- 061 (F13) adds `call_details_heard`.
- 062 (F15) lets a list customer's details be Seri's, naming her call.
- 063 (F22) is an index only.
- 064 (F24) only widens `calls_one_party`.
- 065 (F25) adds `calls.call_back_of` and rebuilds
  `calls_one_automated_per_conversation` with next-day calls left out - every call
  already there meets it.
- 066 (F28) adds `buckets.call_back_voicemail_body` and fills antibiotics' line.

None of 058 to 066 is written by the old code: each only allows what the new code
writes.

**From `up` - tell the agents first:**

- **Letting a call to us ring out switches Taking calls off** (F06): "Missed a call"
  in the app bar; they switch it back on. A lead whose own agent is off rings
  everyone free.
- **Seri answers what nobody takes** (F19-F23): a call to us with nobody free, or
  rung 20 seconds with nobody picking up; a list customer's 1 nobody took; her own
  call's yes nobody took - she comes back on. She takes the name, the email if we
  hold none, a time, and books it. Whatever antibiotics' Calls switch says (F47) -
  it stops her outgoing calls only - while she has her key and pack and is healthy;
  otherwise the line, as today.
- **"Wants a call · Tue 10 AM"** on the queue and the Missed calls card for each time
  she books; at that time, first (F16). What she heard is on the lead's and the
  list customer's page, under the call (F17).
- **The next-day call** (F25-F28): whoever hung up on her, or before she answered,
  gets her call the next calling day at about the time they called - only while
  someone has Taking calls on, whatever antibiotics' Calls switch says (F48) - "We see you called us yesterday. Can I connect you to
  an agent?"; no answer, a voicemail with the day.
- **Texts only to leads from EZ Texting** (F02, F03): a caller made a lead, or a list
  customer, is never sent the missed-call text, and the SMS box says so.
- **A list customer who pressed 1 before this deploy**, whom nobody took and nobody
  has got back to, shows on the Missed calls card (063).

**After `up`:**

1. **The logs** ("Logs", below): `worker.started`; then, if the old code took anyone
   in during the deploy, one `permission.caught_up` with the counts - else nothing.
2. **One test call** (F29's last *Done when*), after 5 PM with nobody taking calls,
   from a phone that is no lead - a team member's: ring (480) 470-8259. Seri answers
   at once - "Thanks for calling eDrugstore, this is Seri. Everyone's busy right
   now..." - or, if someone left Taking calls on, after their 20 seconds, and they
   are switched off. Give a name, an email - or say you would rather not - and a
   time tomorrow, and agree to it as she says it back. In the logs
   `call.incoming` with `to: 'seri'`, `call.seri_after` with `book_callback`,
   `call.seri_callback_booked`; on the queue the new lead, "Wants a call" with the
   time; on its page, under the call, what she heard. It is a real lead from then:
   close it or keep it.
3. **One hang-up:** ring again from another phone that is no lead and hang up during
   her greeting. The next calling day, at about that time and with someone on
   Taking calls, her next-day call rings it: `auto_call.call_back_placed`. Answer:
   she names the day, never the time, and asks to connect you; say no, and end it.

**What to watch** with the first real callers:

- `call.seri_answer_failed`, `call.seri_hand_over_failed`, `call.seri_back_failed`,
  `auto_call.list_to_seri_failed`, `auto_call.seri_back_failed`: each falls back to
  today's line or goodbye - one now and then is a dropped line; several, report it.
- `call.ring_missed` with `switchedOff: true`: the agents it switched off - expected;
  if agents leave Taking calls on while away, they will see it often.
- `auto_call.call_back_refused` and its `reason`: a next-day call the rules stopped -
  `got_back`, someone called them meanwhile, is the usual one.
- `sms.no_permission`: a text refused for a number we may not text - expected for
  callers and list customers.
- `permission.caught_up` more than once: a writer forgot its grant - report it.
- `call.finished`: `outcome` is what was saved - `missed` for a call to us nobody took, Seri's included - and `reported` Twilio's word (F35).

**To stop Seri's calls to antibiotics' leads**, switch antibiotics' Calls off:
Admin > Configuration > Calls, or `npm run bucket -- calls antibiotics off`
("Automated calls: switching the robot on and off", above). **Calls to us and her
next-day calls are still hers** (F47, F48): the switch never stops her answering,
nor calling back whoever hung up on her. To stop those too, on the server: `AUTO_CALLS` off (and recreate api and
worker, above) - every automated call stops with it - or `OPENAI_API_KEY` taken
out. Callers then hear the line, as before this deploy, and the agents' switch-off
after a missed ring stays.

### During a deploy

**A call with Seri is picked back up.** As the api stops, it hands her line back
to Twilio; Caddy holds Twilio's reconnect until the new api is up - a few seconds
- and she goes on where she was (`AI-AGENT.md`, "When the line drops").

**The Caddyfile reaches Caddy by itself.** It is `caddy/Caddyfile`, its folder
mounted and Caddy run with `--watch`, so a `git pull` that changes it is reloaded
within about ten seconds; a broken one is refused, logged by Caddy's `watcher`,
and the running config kept. A deploy that changes the `caddy` service's compose
settings recreates its container by itself - the site down a second or two.

## The images

`backend/Dockerfile` has two stages:

- **`dev`** - every dependency (`npm ci`), the source, the scripts and the build.
  Local `docker compose` builds this stage (`target: dev`): the api and the worker
  run under ts-node with `src/` mounted, and `npm run dev:*`, `dev:auto-call` and
  the live checks work.
- **`production`** - what the server builds (`docker-compose.prod.yml`, `target:
  production`): the compiled `dist/` from the stage above, production dependencies
  only (`npm ci --omit=dev`), and what `npm run migrate` reads
  (`scripts/migrate.js`, `src/db/migrations/`), run as the unprivileged `node`
  user. No ts-node, no tests, no dev scripts: `npm run migrate`, `bucket`,
  `twilio:configure`, `openers:send-waiting` and `create-superadmin` run there;
  anything `dev:` cannot run there at all (`ts-node: not found`).

The api and the worker run compiled `dist/` - `npm run api` and `npm run worker` -
never ts-node.

## The first account

On the very first deploy, after migrating, create the first superadmin. It prints a
temporary password once; the first sign-in with it asks for a password of one's
own (`AUTH.md`, "The first account"):

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run create-superadmin -- you@example.com "Your Name"
```

(`dev:create-superadmin` is the laptop's, with ts-node - `RUNNING.md`.)

## What stops the api starting

The api refuses to start in production on any of three things, logging
`api.refused_start` with the `reason` (`api/startup-checks.ts`):

- `JWT_SECRET` a placeholder or shorter than 32 characters - generate one with
  `openssl rand -hex 32`;
- `EZT_WEBHOOK_TOKEN` missing or shorter than 16 - generate one with
  `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`;
- the seven Twilio settings only partly set - all or none (`ENVIRONMENT.md`).

And in any environment on a broken knowledge pack of Seri's
(`ai_knowledge_invalid`, with the `pack`, `api/index.ts`): the packs are in the repo,
so a broken one is a bug, found on the first start; or on a bucket naming a pack
that is not compiled in (`ai_pack_unknown`, with the `bucketId` and the `pack`) - a
migration that gave a bucket a pack this build does not have (`AI-KNOWLEDGE.md`,
"Packs"). The database not answering at start is not a reason: the api starts as
before, logging `api.packs_unchecked`.

## Pointing Twilio at the server

On the first deploy that has calling, and whenever `PUBLIC_URL` or a Twilio
setting changes, run last - **only ever on the server**:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run twilio:configure
```

It points the TwiML App and the phone number at this server, and refuses to move
either from something another server relies on unless `--take-over` is passed;
`-- --dry-run` shows what it would do. Run from a laptop with production's number,
it would move production's calls to that laptop. `TWILIO-SETUP.md`, "Pointing
Twilio at the server" and "Deploying it".

## Automated calls: switching the robot on and off

The variable is `AUTO_CALLS` (`ENVIRONMENT.md`). Calling must be set up first. On
the server every number may be rung: `AUTO_CALL_TEST_NUMBERS` is for laptops only.

**To switch it on:**

1. Add `AUTO_CALLS=on` to the server's `.env`.
2. Recreate the api and the worker - not `docker compose restart`, which keeps the
   old environment, so calls stay off:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d api worker
   ```

3. Check Admin > Configuration > Calls: **On**, the call-back number production's
   (480) 470-8259, 11:00 AM - 5:00 PM, Monday to Friday. That screen shows the
   api's setting only; for the worker, its `worker.started` log line says
   `autoCalls` `on` (CloudWatch, stream `worker`).
4. Agents reload the app, then switch **Taking calls** on - the switch shows only
   on a page loaded after the switch-on. With nobody on, the robot calls nobody.
5. The first calls go out as soon as someone is free, inside the calling hours:
   the leads already waiting for a reply are due at once, oldest first; a lead
   that arrives after the switch-on is called an hour after its text, ahead of
   them (`AUTO-CALLS.md`, "Leads already waiting"). Watch them on the leads'
   timelines and Admin > Leads' Call column.

**To switch it off:** take `AUTO_CALLS` out of `.env` and run the same `up -d api
worker`, outside the calling hours - a call still going loses its webhooks (404)
the moment the api restarts without it.

**Each bucket's calls** have a switch of their own (B34; `AUTO-CALLS.md`, "A
bucket's switch") - Seri's too, the one switch for her calls since B58 - read at
every look - no restart. `AUTO_CALLS` off, no bucket is called whatever its switch
says:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- calls antibiotics off
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- calls antibiotics on
```

Locally it is `docker compose exec api npm run dev:bucket -- calls antibiotics off`.
A key it does not know lists the buckets there are. Each change is recorded as
`bucket.switched` (`AUDIT.md`). A call already going goes on. `on` is refused
without `OPENAI_API_KEY`, or for a bucket with no knowledge pack - Seri could take
none of its calls - and nothing is changed. The same switch is on Admin >
Configuration's Calls tab, no server needed (B32; `ADMIN.md`, "The texts and calls
switches").

**Each bucket's texts** have a switch of their own too (B26; `BUCKETS.md`,
"Switching a bucket on"), read by the worker every cycle - no restart. Off, its
EZ Texting group is not read and its people wait there; switched on, the next
cycle takes in and texts everyone waiting. Antibiotics' is on; a new bucket's is
off until switched on:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- texts <key> on
```

Locally it is `docker compose exec api npm run dev:bucket -- texts <key> on`. Each
change is recorded as `bucket.switched`, `which: 'texts'`. Switched on, it says
when its group is not set yet - nobody is read until it is. A conversation
already going goes on when its bucket's texts are switched off. The same switch
is on Admin > Configuration's Texts tab (B32), refused there until the group is
set.

**Each bucket's EZ Texting group** (B21; `BUCKETS.md`, "Finding people").
Antibiotics' was filled by the worker from `EZT_GROUP`, once, at its first cycle
after Phase 8's deploy; that fill and the variable went in B55. A bucket with no
group makes Admin > Overview's EZ Texting groups Degraded, and nobody in it is
read. A bucket's main group - made on the account by the client, 16 characters at
most - is set by name:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml exec api npm run bucket -- group <key> "<group name>"
```

Locally it is `docker compose exec api npm run dev:bucket -- group <key> "<group name>"`.
It refuses a name over 16, one not on the account, or a group another bucket holds,
and says the group it replaced. A group renamed on the account is followed by
itself; one deleted makes the check Degraded, naming it, until another is set.

**The switch-over** (B25; `POLLER.md`, "The switch-over", a record) ran once, on
production, from Phase 8's deploy: everyone already in antibiotics' group moved to
"<group> - In app" without a text, 25 a cycle, ending with one
`bucket.switched_over` in the activity log, which keeps the old poller's
checkpoint. Its code went in B55, with the checkpoint row (046).

## Seri, the AI agent

**Her key.** `OPENAI_API_KEY` goes in the server's `.env` before the deploy that
should use it, so its `up -d` recreates the api and the worker with it.
Added later, recreate both - a `restart` keeps the old environment:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d api worker
```

**Her switch** is the bucket's calls switch, above - one switch since B58: on, she
calls its leads; off, nobody does, and a call already with her finishes - every
call is hers (B54; `AI-AGENT.md`, "Switches and rollout"). It stops her calls to
its leads only: a call to us (F47) and her next-day call (F48) are hers whatever it says. Her own switch and its
command, `npm run ai-agent`, are gone: migration 044 joined it into `calls_on`,
on only where both were on, each bucket's two kept in the activity log
(`bucket.switches_joined`) - on production since Phase 8's deploy, 2026-12-12.

**Watching her first calls:** each lead's timeline shows her conversation under
the call (`TIMELINE.md`, "A call Seri took"); the logs are in CloudWatch -
`ai_relay.*`, `auto_call.ai_after`, `auto_call.dial` (`LOGGING.md`). The words are
only in `call_ai_turns`, never in the logs.

## Resending after an outage

After EZ Texting has been down for longer than the opener retry waits, the leads
that arrived meanwhile never get their first question by themselves (`OPENERS.md`,
"Retrying a failed opener"). `npm run openers:send-waiting` sends it to them, by
hand, once a person has looked at the list - which leads, and how it sends, is
`OPENERS.md`, "Resending after an outage".

Run it on the server, in the worker container, which has EZ Texting's credentials -
during the day, once EZ Texting is working again:

1. **See who would get one.** Sends nothing.

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec worker npm run openers:send-waiting -- --from 2026-10-14 --dry-run
   ```

2. **Send five, then check they arrived** - in EZ Texting, or on the leads'
   timelines.

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec worker npm run openers:send-waiting -- --from 2026-10-14 --limit 5
   ```

3. **Send the rest.** The five already sent are not listed again.

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml exec worker npm run openers:send-waiting -- --from 2026-10-14
   ```

The arguments (`core/resend-args.ts`): `--from` (required) and `--to` (now unless
given) - the window the leads arrived in; `--every`, seconds between texts (30 by
default, never under 10); `--limit`, stop after so many; `--dry-run`. A date or
time without an offset is **Arizona time** (`2026-10-14`, `2026-10-14T09:30`) -
Phoenix keeps one offset all year; one with `Z` or an offset is taken as written.
Locally, without a build, the command is `npm run dev:openers:send-waiting`.

What a dry run prints:

```
Leads that arrived Oct 14, 2026, 12:00 AM to Oct 16, 2026, 9:48 AM, Arizona time.

3 waiting for a first text, oldest first:
  #1 Priya ··0142  arrived Oct 14, 2026, 4:48 PM  5 failed attempts
  #2 Leo ··0188  arrived Oct 15, 2026, 3:48 AM  1 failed attempt
  #3 - ··0199  arrived Oct 15, 2026, 1:48 PM  5 failed attempts
Would send 3, one every 30 seconds - about 1 minute.
Dry run: nothing was sent.
```

It exits 0 when it finished or after a dry run, and 1 when the arguments were
wrong, another run was going, or it stopped at a text that did not go out - in
which case run the same command again to carry on. Ctrl+C is safe.

## Logs

**`docker compose logs` returns nothing on the server.** The production override
sets the `awslogs` log driver on the api, the worker and caddy, so their output
goes to CloudWatch: log group `/leads-app`, region `us-east-2`, one stream per
service - `api`, `worker` and `caddy`. Locally there is no override, so `docker
compose logs` works as usual: the same command behaves differently in the two
places - worth remembering before concluding a service is silent. What each line
says is `LOGGING.md`.

Two things about that driver, both in `docker-compose.prod.yml`:

- **A missing IAM permission stops containers starting,** rather than merely
  losing logs - Docker fails at container creation. The instance role needs
  `logs:CreateLogStream` and `logs:PutLogEvents`, plus `logs:CreateLogGroup`
  because `awslogs-create-group` is on.
- **Logs are shipped non-blocking,** because Docker's default blocking mode lets a
  slow log endpoint stall writes to stdout and with them the request handling.
  Under sustained pressure lines are dropped instead.

Retention is set on the log group itself, not in the repo - 30 days.

## The database

The database is RDS; backups are its own (`ARCHITECTURE.md`, "Outside
services"). Both `db/pool.ts` and `scripts/migrate.js` connect with `ssl: {
rejectUnauthorized: false }` when `NODE_ENV=production`, and with no SSL locally.
RDS certificates are signed by Amazon's CA, which Node does not trust by default;
a production `DATABASE_URL` carries `sslmode=require`, so without this the first
connection fails with `self signed certificate in certificate chain`. The
connection is still encrypted - only the issuer check is skipped, acceptable
because RDS is reachable only from inside the VPC. Point `ssl.ca` at the RDS CA
bundle if strict verification is ever wanted. `psql` does not hit this, as it does
not verify by default - so a working `psql` connection is not evidence that the app
will connect.

The app's connections also run with `jit=off` - Postgres's compile step cost more
than the queries it was applied to (`QUEUE.md`, "How fast it is") - and give up
waiting for a connection after ten seconds (`connectionTimeoutMillis`), so a
starved pool answers 500 and recovers rather than hanging until someone restarts
it. The database is only ever changed by a migration and by the app itself - never
by hand (`WORKFLOW.md`, "Migrations").

## When it goes wrong

Three ways the system goes quiet crash nothing, so whatever watches it alerts on the
absence of activity as well as on errors - the first three rows.

| What you see | What it means | What to do |
|---|---|---|
| No new leads; `poll.bucket_failed` lines where `poll.tick` should be | EZ Texting cannot be read - it is rejecting us, or down: the worker keeps cycling and the api answering, and people simply wait in their groups. The health check's `poller` goes degraded (`LOGGING.md`, "Health endpoint") | Check the account and its credentials; once it works, the next cycle takes everyone waiting in - they are still in the group. "Resending after an outage" for first questions that failed meanwhile |
| No `poll.tick` at all from the worker | The worker died without its container stopping: nothing logs from that process. The last poll time is in the health report for this reason (`LOGGING.md`, "Health endpoint") | Recreate the worker: `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d worker` |
| `poll.tick` with `failed` above 0, beside `poll.contact_failed` or `poll.move_failed` lines | The database refused one person, or EZ Texting refused a move. The rest of that poll went on, and every poll reads them again - still in the group - until it works (`POLLER.md`, "Why each piece is there"). The health check stays ok - EZ Texting was read - so these lines are the only sign | Its `err` says why; fix that, and the next poll takes them in, or moves them. A `createdAt` finds the contact in EZ Texting, a `leadId` the lead |
| `poll.rate_limited` lines | The account's 200 EZ Texting requests a minute were spent - a backlog being taken in and moved, two requests a person, and the account is shared with the client's own use. The poll stops there each cycle and goes on the next (`POLLER.md`, "Why each piece is there") | Nothing, while `moved` keeps rising on `poll.tick`: the backlog drains at the limit's pace. If it never does, something else is spending the account's requests |
| The api or the worker will not start after a deploy, and `docker compose logs` shows nothing | A missing CloudWatch permission - Docker fails at container creation | Give the instance role the three `logs:` permissions, or drop `awslogs-create-group` and create the group by hand |
| `api.refused_start` in the `api` stream | A production setting that would leave a hole - its `reason` says which ("What stops the api starting") | Set it in `.env`, then `up -d api worker` |
| `run --rm api npm run migrate` fails | A migration's SQL failed. Its file ran in one transaction, so it left nothing behind; the old code is still running | Do not run `up`. Fix the migration in a new commit and deploy again ("Deploying", step 2) |
| Signing in and every page fail straight after a deploy | The migrations were skipped, or `up` ran after one failed: the new code reads a column that is not there | Run `npm run migrate` ("Deploying", step 2); if it fails, the row above |
| `self signed certificate in certificate chain` | The app connected to RDS without `NODE_ENV=production` | The compose override sets it; check the service runs with `docker-compose.prod.yml` |
| Calls stopped and `auto_call.webhooks_silent` in the worker's log | Twilio's reports are not reaching the api: `PUBLIC_URL` wrong, the api down, or `AUTO_CALLS` changed for the worker only | Recreate both containers with the same `.env` (`up -d api worker`); check `PUBLIC_URL` |
| `auto_call.twilio_refusing` | Twilio refused a call for our account's reasons - the key, the account, a limit; the robot pauses 15 minutes and tries one call again | Check the Twilio account; no lead's call is used up (`AUTO-CALLS.md`, "When Twilio refuses") |
| Admin says automated calls are On, and nothing is called | Nobody has Taking calls on, it is outside the hours, nobody is due, the worker has them off, or Seri can call for none of the buckets whose calls are on - no `OPENAI_API_KEY`, or none of them has a knowledge pack (`auto_call.no_caller`) | The worker's `worker.started` line; someone switched on; the hours and each bucket's Calls switch on Admin > Configuration > Calls; the key |
| Calling is Degraded on Admin > Overview, or leads who call ring nobody | The number or the TwiML App points elsewhere | `TWILIO-SETUP.md`, "When it goes wrong" |

## History

- 2026-12-29 · Phase 11's deploy: F01-F48, on `main` since PR #45; her switch stops her calls to its leads only, her next-day calls hers too (F48) · docs read against the code
- 2026-12-28 · Phase 11's deploy: her next-day calls go whatever the Calls switch too; the switch stops her calls to antibiotics' leads only · F48
- 2026-12-28 · Phase 11's deploy: Seri answers calls to us whatever the Calls switch; it stops her outgoing calls only - stopping her answering is `AUTO_CALLS` or the key · F47
- 2026-12-27 · Phase 11's deploy: `call.finished`'s saved outcome, among what to watch · F35
- 2026-12-27 · Phase 11's deploy written whole: the migrations in order, what changes from `up` for the agents, the test call and the hang-up after it, what to watch, how to stop Seri answering · F29
- 2026-12-27 · Phase 11's deploy: what the old code takes in between `migrate` and `up` is given its grants by the worker · F30
- 2026-12-27 · Phase 11's deploy: 066 · F28
- 2026-12-27 · Phase 11's deploy: 065 · F25
- 2026-12-27 · Phase 11's deploy: 064 · F24
- 2026-12-27 · Phase 11's deploy: 063, and the press-1s it brings onto the card · F22
- 2026-12-26 · Phase 11's deploy: 062 · F15
- 2026-12-26 · Phase 11's deploy: 061 · F13
- 2026-12-26 · Phase 11's deploy: 060 · F08
- 2026-12-26 · Phase 11's deploy: 059 · F07
- 2026-12-26 · Phase 11's deploy: 058 · F06
- 2026-12-26 · Phase 11's deploy, begun: 057 · F01
- 2026-12-24 · E12's deploy: 056, nothing to run or set, what the sweep logs now; Phase 10's deploy run, seen on production · E12
- 2026-12-24 · Phase 10's deploy: 055, the Missed calls card's index · E10
- 2026-12-24 · Phase 10's deploy: 054, a rep's call to a list customer · E11
- 2026-12-23 · Phase 10's deploy: if Phase 9's has not run, it goes with it, 047 to 053 · docs check
- 2026-12-22 · Phase 10's deploy: 052 and 053, nothing to run or set, one test call after · E07
- 2026-12-17 · Phase 9's deploy: 047-051, nothing run by hand, what to watch, how to stop list calls · C29
- 2026-12-17 · `auto_call.no_caller`'s fault row: Seri's own card gone (B58) - each bucket's Calls switch, a pack, the key · audit
- 2026-12-12 · Seri's switch: the warning for the deploy bringing 039-044 removed, that deploy done · B46
- 2026-12-12 · The deploy after Phase 8's done: 045, 046 and the dashboard on production, `EZT_GROUP` out of the server's `.env` · release
- 2026-12-12 · The deploy after Phase 8's brings the dashboard too: no migration, nothing to run · release
- 2026-12-12 · The deploy after Phase 8's also brings 046 and the switch-over's code going (B55); `EZT_GROUP` out of the server's `.env` after it; the switch-over and the group's fill described as done · B55
- 2026-12-12 · The deploy after Phase 8's: 045, what it checks, and the minute the old worker's intake fails between `migrate` and `up` · B13
- 2026-12-06 · Seri's switch is the bucket's calls switch, `npm run bucket -- calls <key> on|off`, on refused without her key or a pack; `npm run ai-agent` gone; not switched during the deploy that brings 039-044 · B58
- 2026-12-05 · The switch-over's watch: `lagging`, the list catching up with its moves · B56
- 2026-12-04 · Each bucket's texts and calls switches also on Admin > Configuration · B32
- 2026-12-03 · Each bucket's texts switch, `npm run bucket -- texts` · B26
- 2026-12-03 · Each bucket's group: `EZT_GROUP` kept on the server until B55; the switch-over and what to watch · B25
- 2026-12-03 · When it goes wrong: the two-group read's lines - `poll.bucket_failed`, `poll.move_failed`, `poll.rate_limited`; `MoreThanOneBucket` gone · B24
- 2026-12-03 · A bucket's EZ Texting group: antibiotics' filled by the worker after the deploy; `npm run bucket -- group <key> "<name>"` for a new bucket's · B21
- 2026-12-02 · Seri switched off for a bucket means none of its leads is called - it said the next call "gets its script"; what the old code does while 040 runs; Seri off as a reason nothing is called · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · Seri's switch per bucket: the command names the bucket, `npm run ai-agent -- antibiotics on`; not to be switched during the deploy that brings 039 · B35
- 2026-11-30 · The api refuses to start on a bucket naming a knowledge pack not compiled in; a broken pack named · B36
- 2026-11-30 · A bucket's robot calls switched with `npm run bucket -- calls <key> on|off` · B34
- 2026-11-28 · "When it goes wrong": a second bucket stopping the poller · B08
- 2026-11-28 · "When it goes wrong": a contact the database refuses (`poll.contact_failed`), which the health check does not show; and EZ Texting failing logs `poll.failed`, not a `poll.tick` with `inserted` at 0 - the worker logs `poll.tick` only on a poll that read the account. "Why the migrations go first" points to `WORKFLOW.md`, "Migrations", for how a migration suits the old code, rather than saying it again · review of B01-B06
- 2026-11-28 · The migrations run before the new code starts: `build`, `run --rm api npm run migrate` with the new image, then `up -d`. Until then the steps were `up -d --build`, then `exec api npm run migrate` - for those seconds the new code ran on the old database; with 017, signing in and every page would fail until it had run (`WORKFLOW.md`, History, 2026-10-30). Proved locally: `build`, the new image migrating a scratch database while nothing new ran, `up -d api`, health 200; and the `production` image migrating a scratch database, as `node`, with no ts-node. The order first planned built only `api` and `worker`, which would have left the frontend - built into the Caddy image - on the old version · B02
- 2026-11-27 · Written from `WORKFLOW.md`'s "Deploying" and "The images", `SCHEMA.md`'s "Connecting", `LOGGING.md`'s "The two ways this system goes quiet", `POLLER.md`'s resend steps, `AUTH.md`'s first superadmin, `AI-AGENT.md` section 7's commands and T26's going-live steps; every production command given with both `-f` files - `docker compose exec api npm run migrate` had been written without them · D08, D09, D11, D16, D13, D43, D34
- 2026-11-24 · Seri's code and migrations 022-024 deployed, her switch off; `OPENAI_API_KEY` set; her switch on Admin > Configuration as well as the command · A22, PR #31
- 2026-11-23 · The Caddyfile in `caddy/`, its folder mounted and watched: before, the file was mounted on its own, `git pull` replaced it, a running Caddy kept the old one, and Caddy had to be recreated by hand with `up -d --force-recreate caddy`. The reload and the refusal of a broken file were both seen on the `caddy:2` image locally · review Q11
- 2026-11-22 · Two image stages; before, the server's image carried every dev dependency, the tests and the dev scripts - guarded only by `NODE_ENV` - installed without the lockfile, and ran as root. Proved before the change: the production image migrated a scratch database (24 files), ran `ai-agent`, and started the api with `NODE_ENV=production` - health 200, Seri's knowledge loaded; a dev script in it refused; the local `dev` image as before · review H13
- 2026-11-13 · A call with Seri picked back up across a deploy; Caddy holds the reconnect · A21
- 2026-10-30 · Automated calls switched on in production, migrations 014-020 deployed with `AUTO_CALLS` unset and switched on after, as T26's steps say · T26
- 2026-10-16 · `openers:send-waiting`, the resend after an outage; run on production that day (`POLLER.md`, History) · T0
- 2026-10-05 · `twilio:configure` only ever on the server: production went live on (480) 470-8259 · Jeel
- 2026-09-14 · The deploy command takes the production override: `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`
