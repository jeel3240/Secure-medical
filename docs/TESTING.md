# Testing it

Every way the app is tested, and the command for each: unit and route tests,
lint and type checks, the live checks against a real Postgres, the upgrade
checks of migrations that change existing rows, the speed check,
the end-to-end script, Seri's test sets against OpenAI, walking a flow with one
phone, and the docs check. What each area's tests prove is in its own doc's
Tests table; this is how to run them. Running the app is `RUNNING.md`.

## Before you start

- The app runs locally (`RUNNING.md`): the live checks, the speed check and the
  end-to-end script need this project's `postgres` container up.
- The unit tests need nothing running: they mock the database.
- Seri's test sets and replays need `OPENAI_API_KEY` in the shell, and cost
  OpenAI calls: they are run by hand, never in CI.
- Before a PR, the checks in `WORKFLOW.md`, "Before opening a PR".

## Unit and route tests, lint, types

```bash
cd backend
npm test                     # Jest - unit and route tests; the database mocked
npm run lint                 # ESLint, src and scripts
npx tsc --noEmit             # the app's types
npm run typecheck:scripts    # scripts/ and the tests, with the app
```

A file's coverage, for a ticket that asks for it (B22): `npx jest
src/core/arrivals.test.ts --coverage --collectCoverageFrom=src/core/arrivals.ts`.
It writes a report to `backend/coverage/` - ignored by git (`.gitignore`); one was
committed by mistake once.

```bash
cd frontend
npm test                     # Vitest with jsdom and Testing Library, once
npm run test:watch           # the same, watching
npm run lint                 # ESLint, with the React hooks rules
npm run build                # tsc then vite build - also what catches a type error in a test
```

The unit and route tests cover behaviour in isolation. The frontend's tests cover
logic first: a screen is easy to judge by eye, a dropped response or an off-by-one
is not. `vite.config.ts` lets Vitest load the stylesheets under `src/styles` for
real, which the type-system test needs (`FRONTEND-STYLE.md`, "What the type-system
test enforces").

## Live checks

A mocked pool says nothing about aggregates, date windows, transactions or races,
so the SQL is proved against a real Postgres by the live checks,
`backend/scripts/*-live-check.ts`. Run them each on its own freshly migrated
scratch database:

```bash
cd backend
scripts/live-checks.sh                        # all of them, the upgrade checks too
scripts/live-checks.sh flows queue            # just these - the names without -live-check
scripts/live-checks.sh harness-upgrade-check  # an upgrade check, by its whole name
```

- It uses this project's own postgres (`docker compose ps -q postgres`), the one on
  `localhost:5433`, and never touches the `leads` database.
- A migration that fails stops that check with the migration's own error.
- It prints one line per check, with how many passed and its verdict, and exits 1
  if any failed.
- Each check refuses to run against a database that holds leads (the presence
  check: users). Its header comment gives the command to run it by hand.
- Every check uses the one `check()` in `backend/scripts/check.ts`, which compares
  values whatever the order of their keys and prints the verdict the runner reads.
  Beside it, `refusedBy` names the constraint that refused a row, and `rolledBack`
  tries statements - or the app's own functions, on its connection - in a
  transaction that is always rolled back: for a check that must drop an index, or
  add a second bucket, without the checks after it seeing that. `eventually` reads
  again until a condition holds, 5 seconds at most: for work done after a response
  has gone, and for a time set by the api's clock that the database reads - "due
  now" is the api's, and the database's clock may be a moment behind
  (`CALLBACKS.md`, "Seri's call backs"). `live-flow.ts`
  gives a check the antibiotics bucket (`antibiotics()`) and, for a conversation
  seeded by hand, its active flow (`ANTIBIOTICS_FLOW`). `backend/scripts/live-flow.ts` puts a check's lead somewhere in a flow through
  the real reply path, so it has the rows a real lead has. Nothing is sent.
- A check that runs the real poller stands EZ Texting in with
  `backend/scripts/fake-ezt.ts` (B24): an account of groups and contacts that
  answers the read, a contact read alone, the groups, the move and the send as EZ
  Texting does - one contact per phone, the name filter taking any case, an add
  making a contact; with `listLag`, its list a set number of reads behind each move,
  as the account's lags (B56) - and keeps every text, move and read alone for the
  check to read. `install()` puts it in place of
  the client's calls; the end-to-end script uses its `http` side instead, keeping
  the client's own code. Nothing leaves the process.
- Every lead a check makes is seeded with `seedLead` - next.

Which check proves what is in each area doc's Tests table.

### Seeding a lead

A lead the poller takes in is three rows written together: the lead, its
conversation and its arrival in the bucket (`bucket_arrivals`, `SCHEMA.md`). Every
lead a live check, the end-to-end script or a dev script makes comes from
`backend/scripts/seed.ts`, with the same three - so when a reader moves from one
table to another, as "Received" and "Source" move to the arrival (B11), the seed
changes in one place, not in every check.

| Call | Writes |
|---|---|
| `seedLead(db, { phone, ..., conversation })` | The lead - its names, made at its `received` time, holder, unread flag - and, unless `conversation` is `null`, its conversation and its arrival with its source and createdAt, both dated `received`: the conversation begins then, as the poller's (B14) |
| `seedConversation(db, leadId, spec)` | A conversation for a lead made earlier, for a check that starts it later - after a call, say. With it the lead's arrival, unless it has one in that bucket: asking again is not arriving again. `startFlow` (`live-flow.ts`) starts through it |
| `seedBucket(db, { key, name, pack, calls, texts })`, `bucketInsertSql(key, name)` | A bucket of the check's own - its missed-call text and line (B33), its stop line, voicemail and link text (B50) and its hold, place-in-line and busy lines (B53) antibiotics' with its name in front, its stop words and voice antibiotics'; `bucketInsertSql` is its row alone, as SQL, for a check inside a transaction of its own - for a check about several: its flow, active, with no questions - its conversations are given as rows - and, with `pack: true`, antibiotics' pack, the only one compiled in, so Seri can take its calls (B54); with `calls: true`, its calls on - the one switch for them, hers too since B58 - off otherwise, as every new bucket's (B34); with `texts: true`, its texts on (B26) |
| `seedCallList(db, { name, bucket, state, createdBy })` | A call list of the check's own (`CALL-LISTS.md`, C01): a draft in antibiotics unless told, uploaded by the seed's own agent - made once - unless `createdBy` names one; `calling`, `paused` and `done` started, `done` finished. Its caller is "Test caller" and each line its own name - `message {caller_name}`, `ask line`, `form text {link}` - so a check can tell which line was said; never the client's words, which are the code's defaults (C09) |
| `seedListCustomer(db, listId, { phone, phoneGiven, firstName, customerId, email, product, rowNumber, setAside, tries, notPlaced, result })` | One row of that list's file: the next row number unless given; the phone as given the read one unless given; a `null` phone set aside as `bad_number`, as the upload does - never through the upload's own code, which C07 adds |
| `seedListCall(db, listCustomerId, { callSid, outcome, scriptResult, agentId, answeredBy, startedAt, heldAt, keyPressed })` | A list customer's call (C02): automated, with no lead and no conversation, never Seri's - written directly, as nothing places one before C12. Under way unless given an `outcome`, which ends it a minute after it started |
| `seedListCallBeside(db, uploadedBy, call)` | A list customer's call that has ended, in a list of its own, uploaded by one of the check's users so no user is added: seeded beside a check's leads' calls, so every read the check proves runs with a call that has no lead in the table and gives the leads the same answer (C02: `presence`, `hold-offers`, `timeline`, `dashboard`, `auto-dial`) |
| `seedArrival(db, leadId, { result, at, source, bucket, conversation })` | A later arrival for a lead made earlier, at a time of the check's own - someone back (`started`, with the conversation it starts, begun as it arrives), or a re-delivery that does not make them new (`mid_flow`) - for a check about "Received" (B11). The arrival before it in the bucket is marked moved first, as the two-group read would have (B24). Written directly, not through `takeIn` (B23), so a check sets the arrival's time and result itself |

- **`conversation` is required:** `{ start: 'open' }` or `{ start: 'suppressed' }`
  starts it as the poller does (`startConversation`); a row - `{ status, step,
  score, tier, ... }` - writes it as given, on the bucket's active flow; `null` is
  none, and so no arrival: a lead only a script makes, never intake. With
  `arrival: false` the lead has its conversation and no arrival - one the old code
  took in while 028 was deploying, which 045 (B13) filled in; kept for the readers'
  fallback to when the row was made.
- **The lead row is only the person** (B13): its source and `received` time are
  written on its arrival. A lead seeded with no conversation has no arrival yet, so
  its source is held, in that process, for the arrival its first conversation brings.
- **Times are the database's:** `received`, `completedAt`, `expiresAt` and
  `startedAt` - when a conversation began, a row's or `{ start }`'s, for a check
  whose conversations follow one another in time (B12); when not given, the
  lead's `received` with `seedLead`, the arrival's `at` with `seedArrival`, and
  now with `seedConversation` (B14) - take
  `'now'`, a `Date`, `{ ago: '3 days' }` or `{ in: '7 days' }`, worked out by
  Postgres - the laptop's clock and Docker's can differ by seconds. Two leads that
  must arrive at the same instant take one `Date` read from the database (the
  queue check's twins).
- **On a pool, its own transaction**, as the poller's; on a client - `rolledBack`'s,
  a dev script's - inside the caller's.
- **A lead is never re-dated afterwards:** an arrival cannot be changed
  (`AUDIT.md`), so its time is given when it is seeded.
- **Proved against the poller:** `scripts/arrivals-live-check.ts` seeds an open and
  a blocked lead beside two the real poll took in, and checks the rows are the same.

**A robot call** a check starts by hand goes through `startRobotCall`
(`scripts/robot-call.ts`): the real `startAutomatedCall`, for the lead's newest
conversation, as the dialler names it - so the lead needs a conversation, as every
lead the robot calls has (B15). Every call is Seri's (B54), so she is taken as
reachable, and the call is placed only with the lead's bucket's calls on - her
switch too since B58: a fresh database has antibiotics' off (039 left her off
there, and 044 kept calls on only where both were on), so a check turns them on
first with `callsOnFor(db, bucket)` - written directly, no activity record, a
check's setting.
A check about her not being reachable calls `startAutomatedCall` itself. A check
about the conversation itself - an earlier
one, another lead's - calls `startAutomatedCall` with the one it means. A robot
call's row written by hand names it too, with `newestConversationOf` - never left to
030's bridge, which only `calls-upgrade-check` relies on and 045 (B13) dropped.

Not through it: the upgrade checks, which seed an old version's shape by plain SQL
("Upgrade checks"); the speed check's bulk load, which writes the same three rows
for 50,000 leads in three statements; and `scripts/arrivals-live-check.ts`'s own
arrivals, which are what it proves.

## Upgrade checks

A live check's database is empty when it is migrated, so a migration that changes
or fills in existing rows - a backfill, a copy from one column to another, a "stops
unless" guard - never runs over a row there. An upgrade check proves it on rows in
the old shape, as production's database has them. Every such migration ships one
(`WORKFLOW.md`, "Migrations").

An upgrade check is `backend/scripts/<name>-upgrade-check.ts`. It:

1. refuses a database that has been migrated (`refuseUnlessEmpty`);
2. migrates its empty database to the version before the migration it proves -
   `migrateTo('021')`, which runs `scripts/migrate.js --to 021`: every file up to
   and including `021_*.sql`, then stops, recorded in `schema_migrations` as any
   run is;
3. seeds rows in that version's shape with plain SQL - never through
   `src/db/`, whose functions expect today's shape. It reads them the same way:
   a rule the code had then is written out in the check, not imported - a later
   ticket changes it (`arrivals-upgrade-check` writes out 027's "Received", which
   B11 moves to arrivals);
4. takes the rows as they are (`rowsOf`), runs the migration it proves
   (`migrateTo('025')`), and checks each row came through as the migration
   promises - what it must not touch with `asBefore`, what it fills in by value -
   with `scripts/check.ts`'s `check`;
5. runs the rest (`migrateTo()`), so a later migration that cannot run over those
   rows fails here too, and ends with `verdict()`.

The helpers are `backend/scripts/upgrade.ts`; `scripts/harness-upgrade-check.ts`
is the first and the pattern - 021's rows through 022 to 024. `live-checks.sh`
makes an upgrade check's empty database but does not migrate it, and prints the
same line as for any check. By hand, on a database of its own:

```bash
docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE upgrade_check'
cd backend
DATABASE_URL=postgres://app:app@localhost:5433/upgrade_check JWT_SECRET=x EZT_USERNAME=x \
  EZT_PASSWORD=x npx ts-node --transpile-only scripts/harness-upgrade-check.ts
```

`migrate.js --to` takes a number of three digits and refuses anything else, a
number with no file, and a database already past it.

## The speed check

How fast every screen's read is with a lot of leads: it loads 50,000 fake leads
into an empty scratch database and times the function behind each screen, the
reply path and the robot's look for the leads due, every half minute
(`backend/scripts/speed-check.ts`; `QUEUE.md`, "How fast it is"). The leads
come with a log of a dozen records each and a second bucket, one person in a
hundred held for it; Admin > Configuration is timed for one bucket, before that
bucket is added. Beside them a call list of 100,000 customers (C26): the file
uploaded through `createList` - timed once - with a few hundred set aside as
leads', duplicates, bad numbers and on the DNC list; then worked a few weeks - tried,
reached with a status, sent the form and filling it in, not reached, each try a
call - and its reads timed: the Lists page, a list's numbers, its customers (the
first page, a filter, a late page, a search), the pick of who is due, the look's
stops and finishing done lists - those two in a transaction rolled back - and the
results file, read and written. It is loaded before anything is timed, so every
lead read runs beside it. Right after loading, the first reads can run slow while
the database settles - the queue read 151 ms once, 98 minutes later on the same
database: time a surprise again before believing it. The database is vacuumed once loaded, as
autovacuum keeps a live one: only analysed, Postgres priced index-only reads as
table reads and chose plans production would not. The numbers depend on the
machine: compare runs on the same one, before and after a change - on a busy
machine, the two versions in turn on one database.

```bash
docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE speed'
cd backend
DATABASE_URL=postgres://app:app@localhost:5433/speed node scripts/migrate.js
DATABASE_URL=postgres://app:app@localhost:5433/speed JWT_SECRET=x EZT_USERNAME=x \
  EZT_PASSWORD=x EZT_SEND_GROUP=weightloss npm run speed -- 50000
```

## The end-to-end script

The whole system in one run (`backend/scripts/end-to-end.ts`): a lead arrives,
answers the active flow's questions through the real webhook, is scored, reaches
the queue, is claimed, worked, closed, and finally blocked. Then, with automated
calls on, no robot script is active (B54): with Seri off nothing is placed
(`no_caller`); switched on, she calls leads who never replied, through her real
relay, one at a time as one agent is free - its database's five calls at once for
each person free set to one: a transfer the agent takes, its ring with no step, a
transfer nobody takes - first in the queue - and a "no", then the link, which is
texted; that lead's "thanks" afterwards goes to a person (`STATE-MACHINE.md`, rule
2d). The robot places nothing while OpenAI does not answer its check; then a call
back booked, a stop blocked without OpenAI being asked, OpenAI failing mid-call -
the goodbye and a call back due now, the lead first in the queue - and the api
restarting mid-call, the call picked back up.

Then two buckets (B43, `BUCKETS.md`). Antibiotics' group is set by the command's
function, as every bucket's is since B55, and the worker's look then finds nothing
to change; with no past on its database 042 leaves no switch-over to run. A lead added to the group arrives through the **real
poller**, `pollOnce` - the group read whole, from a stand-in account
(`scripts/fake-ezt.ts`) at EZ Texting's HTTP edge - is texted antibiotics' first
question, and is moved to "Antibiotics - In app", which the app makes (B24) - and,
the stand-in's list a read behind her move, the next read leaves her alone (B56); the
health check says the poller
never ran before it, and is fine after. A test bucket is added as a migration
adding one would - its own flow and lines, each starting "E2E test: ", its calls
on, a knowledge pack of its own and no robot script - its group set; its texts off,
as a new bucket's, so the poller leaves it alone until they are switched on (B26),
then reads both. That person, added to
the test bucket while antibiotics' questions are open, is held: tagged **Needs
review · 2 buckets** in the queue and Needs review on Admin > Leads, until an agent
picks them up. A new person in the test bucket gets its first question; with no
reply, Seri calls them with its pack - its brand and offer in her introduction and
her brain's prompt, its key and version saved on the call - and the link she texts
is its link text. With antibiotics' calls switched off - hers, one switch since
B58 - its lead waiting is not called; switched off while a call of hers rings, the answered call gets the goodbye
and a call back due now (`auto_call.seri_unavailable`). They ring back and nobody answers, OpenAI down just then: its missed-call line and text; again, and Seri answers (F20). OpenAI
fails on another call there: the goodbye, the call ends, and a call back due now
puts that lead first in the queue, behind only call backs due before it; with the
test bucket's calls switched off, its lead waiting is not even picked. Last,
people closed in antibiotics arrive in it: Sold starts its questions, Wrong number
records the arrival and nothing more. Each is added to the test bucket's group on
the stand-in account and read by the real poll, then moved - one person in both
buckets' in-app groups.

Then a call list (C27, `CALL-LISTS.md`), list calls on in its database, as C29's
migration, 051, leaves every database. A file is uploaded through the route the Lists page uses,
holding a row for each reason set aside - a bad number, a duplicate, a lead's
number, one on the DNC list, one waiting in another list calling - and started.
One look, wired as the worker's, places a lead's call with Seri first, then the six
customers to call. Every list call's Twilio side is posted to the real webhooks, as
before: Ana presses 1 and Maya's browser rings with a list ring; she accepts, claims
no lead, and after the call sets Ana's status to Email, saves new details and
confirms the newest email - through the customer's page's routes. Ben presses 2:
the form-sent line, one text to the stand-in EZ Texting with his link; the form,
opened through it signed in as no one, shows no email in full; filled in - Form
filled, SMS by the form - and again, a second version. Cal reaches a machine: the
call is turned to the list's voicemail (Twilio's call update, answered by the
stand-in) and due again the next calling day. Dee says nothing twice: the ask
again, then the goodbye. Eve and Fay go unanswered; Fay becomes a lead and is
stopped at the next look. The next calling days are brought forward in the
database, one look each: Cal, Dee and Eve called once a day until their fifth try,
not reached. The next look finds nobody left to call - the list done - and the
results file holds every row in the file's order, Ana's details by Maya with her
email confirmed, Ben's newest form answers beside his file's email, each reason set
aside in words and the number on the DNC list now. Last, someone we do not know
(`PAY-PER-CALL.md`): a stranger rings our number, is made a lead in the first
bucket, antibiotics - called in, never texted - and rings Maya, who takes the call
and the lead; a second, with nobody free, is answered by Seri, who takes his name,
his email - read back - and a time, booked: Wants a call in the queue, never texted -
no permission (F02, F19). Then Cal, from the call list, rings back: Maya is rung as
his, the ring naming his list, and takes it - no lead made, no try counted; then he
rings again with nobody free and hangs up on Seri: on the queue's Missed calls card,
until Maya calls him from his page - dialled from our number, his call and hers, no
try counted - and he is off it. Zed, on a list, presses 1 with nobody free: Seri
books his time, the robot's tries end (F22). Uma hangs up on Seri: not due that day;
the next calling day, the clock stood in, her next-day call goes out, its first line
the day; she rings again and hangs up again: the next one reaches a machine - the
next-day voicemail, the day and our number (F25-F28). A hidden number: Seri asks for
the best number and reads it back - a lead made with it - then the name and a time
(F24). Vic talks to Seri with nobody free; Maya comes free: she offers a person, he
says yes, Maya takes him (F21). A hidden number that is Rex's: checked by name, his
email not asked (F34). Kim names her time first: Seri says it back, takes her name
and email, and the yes to the email books it (F36) - her name kept as she spelled it (F40). Each lead, list customer and 2
its permissions (F01). 327 checks.

The test bucket's pack is put in the registry by the script itself, under a key no
production bucket uses, before anything loads it - so no test pack is compiled into
production.

```bash
docker compose exec postgres psql -U app -d postgres -c 'CREATE DATABASE e2e'
docker compose cp backend/scripts/end-to-end.ts api:/app/scripts/
docker compose cp backend/scripts/fake-ezt.ts api:/app/scripts/
docker compose cp backend/scripts/check.ts api:/app/scripts/
docker compose cp backend/scripts/seed.ts api:/app/scripts/
docker compose exec -e DATABASE_URL=postgres://app:app@postgres:5432/e2e api node scripts/migrate.js
docker compose exec -e DATABASE_URL=postgres://app:app@postgres:5432/e2e -e EZT_SEND_GROUP=stub api npm run e2e
```

The api container must be on the current image - `docker compose up -d --no-deps
api` after a build - or it lacks newer packages. The script runs beside the api in
its container: with Docker's memory at about 2 GB, the two together can leave the
api killed afterwards (SIGKILL in `docker compose logs api`) - the laptop's app
then answers 500 until `docker compose up -d --no-deps api` starts it again. Only `src/` is mounted into it, so
the script and the three files it imports are copied in: an older copy of
`seed.ts` would seed by last build's rules. The script writes rows, so it
refuses a database that holds any; it sets that database's calling hours to every
hour of every day, so it passes whenever it is run. Its header gives the same run
from the laptop's shell.

**What it proves, and what not.** EZ Texting and Twilio are stubbed at their HTTP
boundaries - `axios.post` for a text, and `axios.get`, `axios.post` and
`axios.delete` for the groups and contacts, answered by the stand-in account (its
`http`), which fails the run on anything it does not know; the Twilio library's one
request method, which
answers only "place this call" and fails the run on anything else - and OpenAI is
a local server that `OPENAI_BASE_URL` points at, answering Seri's brain with the
acts and words each step scripts while the brain itself decides. Twilio's side of
each call is its webhooks, posted to the real routes and signed as Twilio signs
them, each at the address the previous answer gave; Seri's relay is the real
WebSocket on a real server. So it proves everything up to the moment a text, a
call or a question to the model would leave the building - and nothing about
whether a real phone buzzes or rings, or what the real model would say.

## Seri's test sets

Run by hand against OpenAI before every change to her knowledge files or her
brain's prompts (`AI-BRAIN.md`, "Tests", says what each checks). A test set runs one
pack at a time - its own cases and the shared ones (B42): a change to a pack runs that
pack's; a change to her brain, every pack's.

```bash
cd backend
OPENAI_API_KEY=... npm run ai:eval:understand -- antibiotics
OPENAI_API_KEY=... npm run ai:eval:speak -- antibiotics
OPENAI_API_KEY=... npm run ai:replay -- --real turns.json --runs 10
```

No pack named, one not compiled in, or one with no cases of its own: the run stops
before asking OpenAI, saying what is missing (exit 2). `ai:replay` is antibiotics'
still - its calls were all antibiotics'.

`ai:replay` says whole real calls - a local export of `call_ai_turns`, never
committed - to the real brain, and exits 1 when a replay breaks a rule.

## Testing a flow with one phone

A real walk needs a real phone, and every path of a flow is several walks. The
poller takes a phone it already holds in again only once the contact is back in the
main group, and not while its questions are still open (`POLLER.md`, "A cycle"), so
each walk would mean moving the contact back by hand. Instead, locally:

```bash
docker compose exec api npm run dev:ask-again -- +16025550123
```

It marks the lead's open conversation expired, if it has one, starts a new one in
the flow its bucket's new leads get - the bucket of its newest conversation - and
sends the first question the way the poller does.
Nothing is deleted: the earlier walks and their answers stay on the lead, and the
reset is a `dev.test_reset` row in the activity log.

- **Local only.** It refuses when `NODE_ENV` is `production` - and the server's
  image could not run it anyway: it holds only the compiled `dist/` and
  `scripts/migrate.js`, with no ts-node.
- **The lead must exist already** - the first walk comes in through the poller -
  and it refuses a blocked number: after a walk that ends with STOP, text START
  from the phone first.
- **The lead keeps its agent history.** A lead somebody holds, closed or left a
  note on still reads Working or Closed on Admin > Leads and in the queue,
  whatever the new walk does. For an untouched lead's tags and statuses, use a
  lead nobody has worked.
- **Replies reach a local api only through a tunnel** and its own EZ Texting
  subscription - `RUNNING.md`, "Receiving real replies locally". Delete the
  subscription afterwards.

## Real calls

A real call needs a real phone and the dev number: `TWILIO-SETUP.md`, "Testing
locally, on the dev number". The robot's call locally rings only
`AUTO_CALL_TEST_NUMBERS`, placed by `npm run dev:auto-call` (`AUTO-CALLS.md`,
"Trying it locally"). The real-phone checklists run so far are tickets: the
robot's, `auto-call-tickets/T26-real-phone-then-live.md`; Seri's,
`ai-agent-tickets/A34-a21-walked-again.md`; a call list's,
`call-list-tickets/C28-real-phone.md`; missed calls',
`missed-call-tickets/F29-proved-and-deployed.md`, where `npm run dev:call-back`
places a next-day call at once (`AUTO-CALLS.md`, "Trying it locally").

A call list on a real phone (C28): one tunnel to Vite on 5173 - its `/api` proxy
reaches the API - as `PUBLIC_URL`, through a scratch config, never committed, that
adds the tunnel's host to Vite's `server.allowedHosts` and `ws: true` to the proxy
for Seri's stream; `call_lists_on`
turned on in the laptop's database; a one-row list of a test phone for each line - a
phone is in one calling list at a time, and a reached customer's list is done; and
`list_call_tries` lowered for the night, so a last try is one call. Its As built
has each step.

## The docs check

```bash
cd backend
npm run docs:check                          # every doc
npm run docs:check -- --strict              # also: every doc in the index
node ../scripts/docs-check.mjs --self-test  # each rule catching its fault
```

What it checks is `DOCS.md`, "Checking a doc".

## When it goes wrong

| What you see | What it means | What to do |
|---|---|---|
| A live check prints `Refusing to run` | The database it was given holds leads (or users) | Run it through `scripts/live-checks.sh`, which makes a scratch database |
| `postgres is not running` from `live-checks.sh` | This project's postgres container is down | `docker compose up -d postgres` |
| `MIGRATION FAILED` beside a check | A migration does not apply to an empty database | Its own error is printed under the line; fix the migration |
| An upgrade check prints `migrate.js --to ... failed`, or `migrate.js failed` on its last step | A migration does not apply over the rows the check seeded | The runner's error follows; fix the migration, or the seed if it is not the old shape |
| An upgrade check prints `Refusing to run: this database has been migrated already` | It was given a migrated database; it migrates its own | Run it through `scripts/live-checks.sh`, or give it a new, empty one |
| `npm run e2e` fails on a missing package | The api container runs an older image | `docker compose build api`, then `docker compose up -d --no-deps api` |
| `ts-node: not found` | A dev script run in the server's production image | Dev scripts run only locally |
| `npm run e2e` stops printing and never exits | Something it waits on never came. Seen once in about 100 runs (B43), after step 16's "saved: transferred", and not caught again | Run it again. To see what it waits on, run it with `NODE_OPTIONS="--report-on-signal --report-signal=SIGUSR2 --report-directory=<a folder>"`, and when it stops, `kill -USR2 <its pid>`: the report lists its open handles |
| A test set or replay throws `OPENAI_API_KEY is not set` | The key is not in the shell | `OPENAI_API_KEY=... npm run ...` |

## History

- 2026-12-29 · The end-to-end paragraph: the missed-call line heard with OpenAI down, as the script has it since F20 · docs read against the code
- 2026-12-28 · `auto-calls.test.ts`: every bucket's calls off - her next-day call placed in the room anyone free makes, none with nobody free or her taking calls nowhere, her health still asked; `auto-dial-live-check`: the same with the real room and due list; `call-backs-due-live-check`: calls off the same due, no pack none; `auto-calls-live-check`: `startCallBack` placed with calls off, `bucket_off` with no pack; `ai-agent-live-check`: her next-day greeting with calls off, `seriBucketIds` keeping a bucket switched off; `activity-live-check`: `readSeriTakesAnywhere`; `ConfigSwitches.test.tsx`: the card and confirm · F48
- 2026-12-28 · `health.test.ts`: `seriCanTake` yes with the Calls switch off, never reading it; `health-live-check`: the same on a real database, no pack and no key still no; `calls-live-check`: a lead's call to us and a list customer calling back go to Seri with antibiotics' calls off, by the real check - both failing on the old rule; `ai-agent-live-check`: with calls off a call to us, a list customer's 1 and her comeback still hers, her own and next-day calls not; `ConfigSwitches.test.tsx`: the card and confirm say so · F47
- 2026-12-28 · `policy.test.ts`: part of an email while given - no move; at a read-back - the whole asked again; `brain.test.ts`: nothing said on a part, the rest read with it as one turn - shown failing with the rule off; `speak.test.ts`: the brief; understand 223 (56 shared, 23 a call to us) - `intake-email-two-parts` 10/10 · F46
- 2026-12-28 · `twilio.test.ts`: Seri's TwiML carries `echoPromptFiltering` and `hints`; what they do is heard on the dev number, not in a test · F45
- 2026-12-28 · `policy.test.ts`: someone else on a number we hold - a no and another name, another name alone, "that's not me", from a number not hidden - asked their email; the held person herself not; shown failing on the old policy · F44
- 2026-12-28 · `brain.test.ts`: a name taken on a call to us counts as said once she has said it - shown failing on the old brain; e2e 327, `ai-agent-live-check` 207 · F43
- 2026-12-28 · `brain.test.ts`: nothing after her first question said, cut inside a piece too, `ai_brain.after_question` only for words; `speak.test.ts`: `throughQuestion`, `hasWords`, the name taken named; `policy.test.ts`: a given first name held; the speak set 43 (24 shared, 8 a call to us) - `intake_confirm_time_alone` 18/20 before, 40/40 after; `intake_misheard_not_a_name` "Payne" said 6/20 before, 0/30 after; the full set 86/86 over two runs · F42
- 2026-12-28 · `policy.test.ts`: `isWholeNumber` US only; `understand.test.ts`: `digitsSaid`, `numberFromWords`; the fragment case 15 of 15; e2e 327 · F41
- 2026-12-28 · `understand.test.ts`: `withSpelling`, `parseActs` with the lead's words; understand 222 (55 shared, 22 a call to us) - both spelled names right every run; the end-to-end script's 29k: Kym as spelled - 327 checks · F40
- 2026-12-28 · `policy.test.ts`: part of a number asked again, `isWholeNumber`; `speak.test.ts`: its brief; `understand.test.ts`: the grader's `numberNotWhole`; understand 220 (53 shared, 20 a call to us) - every call-to-us case 3 of 3, the full set 205 of 220; the end-to-end script's 29h: part of a number first - 326 checks · F39
- 2026-12-28 · `speak.test.ts`: `whereItStands`, a booking's goodbye with its time; the speak set 41 - `intake_book_after_details`, `intake_offer_number_unconfirmed` - 82/82 over two runs; the end-to-end script's 29k and 29j check the brief - 325 checks · F38
- 2026-12-28 · `policy.test.ts`: `afterRefusal`; `brain.test.ts`: a refused booking has the time said back, never silence; the lead's words after a refusal understood; `ai-agent-live-check` 207, e2e 324 · F37
- 2026-12-28 · `callback-time.test.ts`: `namesClock`; `conversation.test.ts`: a time agreed before the last details booked, a later time named the one checked; the end-to-end script's 29k - 324 checks · F36
- 2026-12-27 · `calls.test.ts`: `call.finished` logs the saved outcome beside Twilio's; `calls-live-check` and `auto-calls-live-check`: `finishCall` returns it - `missed`, `answered`, null on a repeat; every live check (69), e2e 319 · F35
- 2026-12-27 · `policy.test.ts`: a hidden number that is someone we hold - name checked, email not asked; nobody, or no name and email, as before; `ai-agent-live-check`: `whoHas` - a lead ahead of a list customer, the newest list's, nobody, a number no one could be - 207; the end-to-end script's 29j, a hidden caller who gives Rex's number - 319 checks · F34
- 2026-12-27 · `policy.test.ts`: a date before today the next to come, with an hour and alone - next year's Saturday refused as a closed day - backend 2796, e2e 317 · F33
- 2026-12-27 · `speak.test.ts`: the read-back line, email and number, never a step of speak's; `brain.test.ts`: read back by code, a part corrected and read back whole; the speak set loses its two read-back cases (39, 20 shared, 4 a call to us), understand gains two corrections (217, 50 shared, 17) - every intake understand case 3 of 3; the end-to-end script's 29b and 29h: the read-backs by code - 317 checks · F32
- 2026-12-27 · `instructions.test.ts`, `policy.test.ts`, `speak.test.ts`, `relay.test.ts` (a call to us now on an inbound call), `ai-agent-live-check`: a call we placed's greeting, reason and brief; the end-to-end script's 29e pins Zed's greeting and reason - 315 checks · F31
- 2026-12-27 · `permissions-live-check`: the grants older code left out - two arrivals, an upload, a 2 - caught up by their rules, dated by their events, recorded, once - 21 checks · F30
- 2026-12-27 · The end-to-end script's 29g - the next-day call reaching a machine, its voicemail with the day - 29h, a hidden number named by the number Seri read back, and 29i, an agent come free while Seri talks, the offer and the transfer; its account of the run brought up to Phase 11 - 314 checks · F29
- 2026-12-27 · `next-day-voicemail-upgrade-check`, new; `bucket-template-live-check`: the template's next-day voicemail, antibiotics' filled; `call-script.test.ts`: the line with a name and without, the day, the number; `auto-call-webhooks.test.ts`: a next-day call's machine, a list customer's too · F28
- 2026-12-27 · `instructions.test.ts`: the next-day greeting - a name, none, yesterday, on Friday, never a time; `policy.test.ts`: `call_back` - yes the transfer, nobody busy and a time, no a call back offered and booked, a stop; `ai-agent-live-check`: her next-day greeting from the call it returns; the evals: four understand and two speak cases for her next-day call - understand 201 of 215 and speak 118 of 123 on the full sets, every new understand case passing, the call-back offer 5 of 5 once worded as one question; the end-to-end script's 29f: her first line · F27
- 2026-12-27 · `auto-dial-live-check`: the next-day call placed before a new lead, nobody free still due, outside hours nothing; `auto-calls-live-check`: `startCallBack` and each refusal; `list-calls-live-check`: no try; `worker/auto-calls.test.ts`: first in the room; the end-to-end script's 29f - a hang-up on Seri, her call the next calling day, the clock stood in - 297 checks · F26
- 2026-12-27 · `call-backs-due-live-check` and `next-day-calls-upgrade-check`, new; `core/call-back-day.test.ts`: the next calling day at their time, after hours, the weekend; "yesterday" and "on Friday" across zones · F25
- 2026-12-27 · `call-naming-nobody-upgrade-check`, new; `calls-live-check`: a hidden number to Seri - a lead made from the number confirmed, an existing lead's and a list customer's named, a non-US one heard only, she unable; `ai-agent-live-check`: her greeting asking the number, her start on a call naming nobody; `calls.test.ts`: her TwiML for a hidden number · F24
- 2026-12-27 · `auto-calls-live-check`: she comes back - recorded once, a time booked `callback_booked`, hung up `transfer_missed` and first in the queue, she unable; `auto-call-webhooks.test.ts`: her comeback at each place, the hold first; `policy.test.ts`, `instructions.test.ts`, `relay.test.ts`, `ai-agent-live-check`: the comeback's name not checked again; the end-to-end script's step 12: Seri back, Riley gone - `transfer_missed` · F23
- 2026-12-27 · `missed-ones-upgrade-check`, new; `list-calls-live-check`: a 1 to Seri - her result, the try, the card, the hold over for it, she unable, got back to; `list-tries.test.ts`: her booking ends the tries; `auto-call-webhooks.test.ts`: the three ways a 1 reaches her; the end-to-end script's 29e - 290 checks · F22
- 2026-12-27 · `policy.test.ts`: someone free mid-intake - the offer once, coming none, a yes the transfer; the intake's tests read nobody free; `brain.test.ts` the same; `auto-call-webhooks.test.ts`: her transfer through the claim and `/incoming/seri-back`; `calls-live-check`: taken - the agent on the call, transferred - and not taken - her comeback once, a third refused, her time booked · F21
- 2026-12-27 · `calls-live-check`: a ring run out to Seri - the agent let go, recorded once, free again, no missed-call callback; unable by then, today's end; the caller gone, no text; the agent's leg leaving it open; `calls.test.ts`: each ring's end; the end-to-end script's step 26 - Seri unable as the ring ran out, the line and the text - and 26b, the ring run out to her - 285 checks · F20
- 2026-12-27 · `calls-live-check`: nobody free - Seri's for a lead, a new caller and a list customer, each bucket asked; unable, missed at once; no bucket, not asked; Twilio asking again; `calls.test.ts`: Seri's TwiML, her greeting not to be had; the end-to-end script: a stranger's call to her - name, email read back, a time booked, the queue's Wants a call - and a list customer hanging up on her, its relay stand-in handing over every parameter - 282 checks · F19
- 2026-12-27 · `calls-live-check`: a call to us Seri could take - no text, no missed-call callback, her result for a lead and a list customer, a list customer's stop, the sweep keeping her result, the dial room; `auto-call-webhooks.test.ts`: `/incoming/seri-after`; `left-open.test.ts`: her result after the sweep's end · F18
- 2026-12-27 · `timeline-live-check`: a call to us Seri was on - her comeback and what she heard; `details-heard-live-check`: her part on a list customer's page; `SeriConversation.test.tsx`, `ListCustomerPage.test.tsx`: her comeback, What Seri heard · F17
- 2026-12-26 · `queue-live-check`: every lead's missed call first, Seri's call back from a call to us; `calls-live-check`: the card with her call back, and a new caller first among the promised calls; `queue-tags.test.ts`, `QueueStatus.test.tsx`, `QueuePage.test.tsx`: Wants a call with the time; the end-to-end script's "first in the queue" checks allow every promised call ahead (`promisedCall`), missed calls now among them - 273 checks · F16
- 2026-12-26 · `details-heard-live-check` and `details-by-seri-upgrade-check`, new; `callbacks-live-check`: Seri's booking replacing a missed call's, hers for a list customer; `core/heard-details.test.ts` · F15
- 2026-12-26 · `call-details-heard-upgrade-check`, new; `ai-agent-live-check` keeps details; `actions.test.ts`, `conversation.test.ts`: a detail kept, the call going on · F13
- 2026-12-26 · `policy.test.ts`: the intake - each slot, read-backs, a time agreed early, a hidden number, a stop, her own calls unchanged · F12
- 2026-12-26 · `health.test.ts`: the background probe and each reason she cannot take a call to us; `health-live-check`: `seriCanTake` against Postgres · F11
- 2026-12-26 · `ai-agent-live-check` proves her comeback - start, refusals, its own turns, its own end; `presence-live-check`: a comeback rings nobody; `relay.test.ts`, `relay-messages.test.ts`, `twilio.test.ts`: the mode and the comeback · F10
- 2026-12-26 · `ai-agent-live-check` starts her on a call to us and a list customer's call, each with its bucket, and counts her fallbacks on calls to us; `relay.test.ts`: a call to us waits on no verdict; `auto-calls-live-check`: a call to us has its bucket's lines · F09
- 2026-12-26 · `list-callbacks-live-check` and `list-callbacks-upgrade-check`, new · F08
- 2026-12-26 · `seri-any-call-upgrade-check`, new; `ai-agent-live-check` and `calls-live-check` read the new constraint names, and a list call of Seri's is allowed · F07
- 2026-12-26 · `missed-ring-upgrade-check`, new; `calls.test.ts` switches off who let a call to us ring out; `calls-live-check` rings everyone free for a lead whose agent is switched off; `presence-live-check` `missed_ring`; the app bar's words · F06
- 2026-12-26 · `calls.test.ts`: a missed-call text that never finishes, or fails, keeps no caller from the line · F05
- 2026-12-26 · `auto-calls`, `auto-dial`, `list-dial` and `list-calls` live checks: a phone with no call permission never picked, refused `no_permission`; `seedListCustomer`'s `grant: false` · F04
- 2026-12-26 · `lead-detail-live-check` reads `flags.mayText`; `SmsCompose.test.tsx`, new; the route's 409 `no_text_permission` · F03
- 2026-12-26 · `lead-texts-live-check` and `agent-sms-live-check` prove a lead who called us is never texted; `retry-openers-live-check`'s lead with no arrival has no permission, so its retry is refused; the end-to-end script's second stranger is never texted · F02
- 2026-12-26 · `permissions-live-check` and `permissions-upgrade-check`, new; the end-to-end script checks each event's permissions - 273 checks · F01
- 2026-12-24 · `missed-calls-saved-answered-upgrade-check`, new; `calls-live-check` runs the real left-open sweep with Twilio stood in - a call to us the caller hung up on during the notice, missed and texted or on the card, a taken one answered - seen to fail on the sweep before · E12
- 2026-12-24 · `calls-live-check` proves who is on the queue's Missed calls card and each way off it, on 055's index; the speed check times the card; the end-to-end script's Cal is missed, on the card, called back, off it - 269 checks · E10
- 2026-12-24 · `list-calls-by-reps-upgrade-check`, new; `calls-live-check` places and refuses a rep's call to a list customer; the end-to-end script's Maya calls Cal from his page - 265 checks · E11
- 2026-12-22 · `list-call-backs-upgrade-check`, new; `calls-live-check` rings, takes, misses and refuses a call-list customer's call back; the end-to-end script's Cal rings back - 263 checks · E09
- 2026-12-22 · The end-to-end script's stranger rings our one number, made a lead in antibiotics; `calls-live-check` proves a hidden number and a call-list customer are not made leads · E08
- 2026-12-22 · The end-to-end script beside the api, in its container, can leave the api killed on a laptop with Docker at about 2 GB - found twice in E04's and E06's runs · E04
- 2026-12-22 · The end-to-end script dials a pay-per-call number: a stranger made a lead and taken, a second missed - 261 checks; `calls-live-check` makes, rings, retries, takes and misses a stranger on a pay-per-call number, two calls at once from one, a blocked one and a failure part-way · E04
- 2026-12-22 · `called-in-upgrade-check`, new; `flows-live-check`, `arrivals-live-check` and `admin-leads-live-check` take a `called_in` conversation; `seedLead`'s conversation may be one · E02
- 2026-12-17 · The e2e's call list finds list calls on from migration 051, rather than switching them on · C29
- 2026-12-17 · The e2e copies `check.ts` and `seed.ts` too; a one-phone walk's reason as the poller has it; C28's scratch config, never committed; History in date order · audit
- 2026-12-16 · "Real calls": a call list's walk, C28, and how its laptop was set up · C28
- 2026-12-16 · The speed check loads a call list of 100,000 customers beside the leads and times its reads · C26
- 2026-12-16 · The end-to-end script walks a call list beside a lead's call with Seri, upload to results; Twilio's stand-in answers a call's update - 254 checks · C27
- 2026-12-15 · `seedListCall` and `seedListCallBeside`; `list-calls-upgrade-check`, new; `calls-live-check` holds a list call's checks and its end, `auto-calls-live-check` runs the robot's paths over one, and five checks run with one beside the leads' calls; `one-calls-switch-upgrade-check` no longer counts the migrations after 044 · C02
- 2026-12-15 · `seedCallList` and `seedListCustomer`; `call-lists-live-check` and `call-lists-upgrade-check`, new; `one-calls-switch-upgrade-check` counts 045 to 047 after it · C01
- 2026-12-12 · Two lines that spoke of B24 and B31 as still to come · audit
- 2026-12-12 · `retire-checkpoint-upgrade-check`, new; the switch-over's part of `poller-live-check`, its unit tests and core/switch-over.test.ts gone with its code; the health and "Synced" checks read `ezt_last_read_at` alone; the e2e sets antibiotics' group by the command - 219 checks; `harness` and `packs` stop at 045 · B55
- 2026-12-12 · `remove-moved-upgrade-check`, new; the seed writes a lead's source and createdAt on its arrival only, holding a source for a lead seeded with no conversation; the upgrade checks whose rows hold what production never had stop at 044; every check that closed a lead without a reason gives one (B52) · B13
- 2026-12-12 · `dashboard-live-check`, new; the speed check times the dashboard, its three periods and its queue part · `DASHBOARD.md`
- 2026-12-06 · `one-calls-switch-upgrade-check`, new; `seedBucket`'s `seri` now `pack` - the calls switch is hers; `seriOnFor` now `callsOnFor`, as a fresh database's 044 leaves antibiotics' calls off; the end-to-end script switches Seri with `switchCalls`; `poller-live-check` reads the switch-over's two records by name, as `bucket.switch%` caught 044's · B58
- 2026-12-05 · The stand-in account reads a contact alone and, with `listLag`, lists it behind a move, as the account does; `poller-live-check` runs the switch-over with its list a read behind, and a person taken in listed again after their questions ended; the end-to-end script 217 checks to 218 - Kit listed after her move, left alone · B56
- 2026-12-03 · `texts-switch-upgrade-check`, new; `seedBucket`'s `texts`, off when not given, as a new bucket's; the stand-in account keeps every read (`listed`); the end-to-end script 215 checks to 217 - the test bucket's texts off, then switched on · B26
- 2026-12-03 · Every check, the speed check and the end-to-end script run without `EZT_GROUP`; `switch-over-upgrade-check`, new; `poller-live-check` opens with the switch-over; the end-to-end script 214 checks to 215 - no switch-over on its database (042) · B25
- 2026-12-03 · `fake-ezt.ts`, the stand-in EZ Texting account, for every check that runs the real poller and the end-to-end script; `poller-live-check`, new; the end-to-end script 207 checks to 214 - both buckets read by the real poll and their people moved; `fake-ezt.ts` copied into the api container with it · B24
- 2026-12-02 · Every call Seri's (B54): the end-to-end script 193 checks to 207 - Seri's calls in place of the script's, no ring step, her failing on antibiotics the goodbye and a call back, nobody called with her off, her switch turned off while a call rings; `seedBucket`'s `script` gone for `seri`; `startRobotCall` passes her as reachable and `seriOnFor` switches her on; `seri-only-upgrade-check` for 040 · B54
- 2026-12-02 · `eventually` in `scripts/check.ts`, shared by the end-to-end script and the live checks; the Seri live check waits with it for a call back due now, which failed every run with the database's clock 14 ms behind · fix after B44
- 2026-12-02 · The end-to-end script across two buckets, 144 checks to 193: the real poller, a test bucket with its own pack and no script - a person held for it, its words, Seri's call and her failing with no script, closed people arriving in it; "When it goes wrong", a run that never exits · B43
- 2026-12-01 · The speed check: a log of real size, a second bucket with held people, a vacuumed database, and Admin > Configuration timed while there is one bucket · B28
- 2026-12-01 · A file's coverage, and `coverage/` ignored - B22's report was committed by mistake and removed
- 2026-12-01 · Seri's test sets name their pack, `-- antibiotics`; a pack with no cases refused · B42
- 2026-11-30 · `packs-upgrade-check`; the start-up check for a bucket's pack proved by starting the api against a scratch database, as `index.ts` is no unit's · B36
- 2026-11-30 · `bucketInsertSql` gives a bucket its transfer lines and voice; `transfer-lines-upgrade-check` · B53
- 2026-11-30 · `bucketInsertSql` gives a bucket its call lines; it writes the database as it is now, so an upgrade check writes its buckets out itself - `calls-switch-upgrade-check` changed to; `call-lines-upgrade-check` runs 035's guard and copy · B50
- 2026-11-30 · `seedBucket`'s `calls`; `calls-switch-upgrade-check`, which also runs its migration's own file in a transaction rolled back, to try the values production cannot have twice · B34
- 2026-11-30 · `bucketInsertSql`; the checks that made a bucket by hand use it or `seedBucket`, now that a bucket needs its missed-call words; `missed-call-upgrade-check` · B33
- 2026-11-30 · The speed check times the queue filtered to one bucket · B27
- 2026-11-30 · `seedBucket`: a check's own bucket, with its own robot script when asked · B18
- 2026-11-30 · The speed check times the robot's look (`leadsToCall`), which B17 changed from every lead's newest conversation to the open conversations · B17
- 2026-11-29 · `startRobotCall` and `newestConversationOf` (`scripts/robot-call.ts`), the one way a check starts a robot call or writes one by hand, now that it names its conversation; `calls-upgrade-check`; the checks whose robot called a lead with no conversation give it one, as the robot never calls such a lead, and `harness-upgrade-check`'s conversation begins when its lead did · B15
- 2026-11-29 · A seeded conversation begins as its lead or arrival does, not when the check ran, and `{ start }` takes `startedAt` too (`scripts/seed.ts`) · the retry and the resend count what happened since a conversation began, and a check's failed attempts, dated when its lead arrived, would have fallen before a conversation begun later; every check passed unchanged · B14
- 2026-11-28 · A conversation row takes `startedAt` (`scripts/seed.ts`), for the timeline check's person in two buckets · B12
- 2026-11-28 · `seedArrival` and `arrival: false` (`scripts/seed.ts`), for a lead back for a new arrival and one with none; `received-live-check`, the rule for "Received" and its three forms agreeing · B11
- 2026-11-28 · `dev:ask-again` starts the walk in the lead's own bucket; `rolledBack` hands over its connection, and `live-flow.ts` the antibiotics bucket and its flow · B08
- 2026-11-28 · "Seeding a lead": `seedLead` and `seedConversation` (`scripts/seed.ts`), the one way a check, the end-to-end script or a dev script makes a lead - with its conversation and arrival, as the poller - and the speed check's load writing arrivals beside it · twenty-four checks wrote leads by hand, setting `ezt_added_at` and `source`, which B11 stops reading and B13 removes · B10
- 2026-11-28 · `arrivals-upgrade-check`, the fourth upgrade check; an upgrade check writes out the rules it reads by, as it seeds by plain SQL · importing `RECEIVED_SQL` would break the check once B11 makes it read a table 027 does not have · B09
- 2026-11-28 · `check.ts`'s `refusedBy` (B04) and `rolledBack` written down; `buckets-upgrade-check`, the third upgrade check · B07
- 2026-11-28 · "When it goes wrong": an upgrade check's last step, which migrates the rest, prints `migrate.js failed` with no `--to` (`scripts/upgrade.ts`, `migrateTo`) · review of B01-B06
- 2026-11-28 · Upgrade checks: `migrate.js --to`, `scripts/upgrade.ts`, `live-checks.sh` leaving an upgrade check's database to it, and the first check, `harness-upgrade-check` · B03
- 2026-11-27 · Written from `docs/README.md`'s "How to test", `FRONTEND.md`'s test commands and `FLOWS.md`'s "Testing a flow with one phone"; the counts of tests and checks dropped, as they drift; the claim that the server's image holds `scripts/` corrected - since review H13 it holds only `dist/`, `scripts/migrate.js` and the migrations · D06, D14, D29
- 2026-11-23 · One `check()` for every live check and the end-to-end script, keys put in order before comparing, so a check no longer passes or fails on the order a query gave them · review Q9
- 2026-11-22 · `live-checks.sh` uses this project's own postgres, and a migration that fails stops its check with its own error · review M37; `npm run typecheck:scripts` added; `ai:replay` exits 1 when a replay breaks a rule; the end-to-end script at 142 checks - 131 on 2026-11-12, 97 before Seri - beside twenty-three live checks
- 2026-11-19 · The answer test set of the first brain, `npm run ai:eval`, removed with it; `npm run e2e` runs the new brain · A34
- 2026-11-17 · `ai:eval:understand`, `ai:eval:speak` and `ai:replay` · A28, A29, A32
- 2026-11-12 · The end-to-end script runs Seri's calls through her real relay, OpenAI a local server · A20
- 2026-10-25 · The end-to-end script runs the robot's calls, Twilio stubbed at its HTTP boundary and its webhooks signed · T25
- 2026-10-06 · The speed check, 50,000 leads · flows
- 2026-09-28 · The end-to-end script and ESLint · Phase 3 tasks 28, 29
