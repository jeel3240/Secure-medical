# Phase 11 tickets: missed calls

The build of `docs/MISSED-CALLS.md`, split into small tickets; each one's state is its
row in "The tickets". Each ticket is one branch off `dev`, merged into `dev` with
`--no-ff`, with its code, its tests and every related doc in the same commit. Read
`MISSED-CALLS.md` first, then the ticket.

**How to work a ticket:** read the ticket and every file it names; build only what
is under *Build*; tick every *Done when*; leave *Not in this ticket* alone. What was
built differently from the ticket goes under *As built* - in the ticket and in
`MISSED-CALLS.md` - in the same commit. The ticket's row below is updated in its own
merge.

## The rules every ticket keeps

**Understand first.** Before a line is changed: the ticket, every file it names, and
the doc that owns the area (`docs/README.md` says which). The code wins over a doc:
a doc found wrong is fixed in the same commit (CLAUDE.md, rule 9).

**Production keeps working.** Jeel deploys `dev` in batches, so every ticket, merged
alone, leaves production working. Groups C and D change nothing a caller hears;
Seri answers a caller only from F19, once what she takes down is kept, saved and
shown (F13 to F17) and her calls end right (F18). Database changes only add: a
migration widens or adds, so the code before it runs on the database after it. A
ticket whose deploy changes what production does says so in its deploy note.

**The gates.** Before a ticket is merged:

- backend: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run typecheck:scripts`;
- frontend, when touched: `npm test`, `npm run lint`, `npm run build`;
- `scripts/live-checks.sh` when any SQL changes;
- an upgrade check for a migration - one that fills in rows proves every row;
- `npm run speed` when a read of the queue, the Missed calls card or Admin > Leads
  changes;
- `npm run ai:eval:understand -- antibiotics` and `npm run ai:eval:speak --
  antibiotics` when Seri's brain, words or pack change;
- `npm run e2e` when a call, a text or the dialler changes;
- `npm run docs:check -- --strict`;
- `docker compose build api worker`, one at a time.

A ticket's *Done when* names the tests that prove it; every new test is seen to fail
on the code before the change.

**The quality bar.**

- A rule is a pure function in `core/` (or `ai/` for Seri) with unit tests; the SQL
  that feeds it is proved against a real Postgres by a live check.
- The database enforces what it can: a foreign key for every link, a unique index
  for every "only one", a check for every fixed set of values.
- Nothing may be lost (`AUDIT.md`): every action writes its `activity_log` row in the
  same statement or transaction; a value that is replaced keeps what it was in that
  row; the permissions list and what Seri heard are add-only.
- No real phone number in the repo, a test or a log line: the 555 range and the two
  Twilio numbers only.
- Every new log event is in `LOGGING.md`. No `any`, no new lint exception, no copy
  of shared SQL - extend the shared piece.
- A migration has the header the others have, and named constraints.
- Seri's lines are facts and goals, worded by her; only a line that must be exact -
  the next-day call's first line - is said word for word.
- `twilio:configure` is never run locally with production's number
  (`TWILIO-SETUP.md`, "Before you start").

**Docs, in the same commit.** Each ticket's *Docs to update* lists the docs it
changes; the body says how things work now, the old text moves to History, and
`SCHEMA.md`, `AUDIT.md`, `LOGGING.md`, `TESTING.md`, `WORKFLOW.md` (migrations) and
`DEPLOY.md` are kept in step.

## The tickets

S is a few hours; M about a day. The *Depends on* column decides what can start.

| # | Ticket | Depends on | Size | Status |
|---|---|---|---|---|
| | **A. Who may be texted or called** | | | |
| F01 | [The permissions list](F01-permissions-list.md) | - | M | Done 2026-12-26 |
| F02 | [Every text checks it](F02-texts-check-permission.md) | F01 | M | Done 2026-12-26 |
| F03 | [The SMS box shut without it](F03-sms-box-shut.md) | F02 | S | Done 2026-12-26 |
| F04 | [Every automated call checks it](F04-calls-check-permission.md) | F01 | S | Done 2026-12-26 |
| F05 | [The missed-call text after Twilio's answer](F05-text-after-answer.md) | - | S | Done 2026-12-26 |
| | **B. The ring** | | | |
| F06 | [An agent who lets a call to us ring out is switched off](F06-ring-out-switches-off.md) | - | M | Done 2026-12-26 |
| | **C. Seri on any call** | | | |
| F07 | [The database lets Seri be on any call, and come back](F07-seri-on-any-call-database.md) | - | S | Done 2026-12-26 |
| F08 | [A callback for a list customer](F08-list-customer-callback.md) | - | M | Done 2026-12-26 |
| F09 | [Seri's session: whom she is talking to](F09-seri-session-party.md) | F07 | M | Done 2026-12-26 |
| F10 | [Seri's session: why the call is hers, and her comeback](F10-seri-session-mode.md) | F09 | M | Done 2026-12-26 |
| F11 | [Seri's readiness, in the api](F11-seri-readiness-in-api.md) | F09 | S | Done 2026-12-26 |
| | **D. Seri's intake** | | | |
| F12 | [The intake: the policy](F12-intake-policy.md) | F10 | M | Done 2026-12-26 |
| F13 | [A detail kept mid-call](F13-detail-kept-mid-call.md) | F12 | M | Done 2026-12-26 |
| F14 | [The intake: her words, the pack and the evals](F14-intake-words.md) | F12 | M | Done 2026-12-26 |
| F15 | [What she heard fills the record](F15-heard-fills-the-record.md) | F08, F13 | M | Done 2026-12-26 |
| F16 | [The queue and the card show Seri's callback](F16-queue-and-card.md) | F08, F15 | M | Done 2026-12-26 |
| F17 | [What Seri heard, on the pages](F17-pages-show-it.md) | F15 | S | Done 2026-12-27 |
| | **E. Seri answers** | | | |
| F18 | [How a call to us with Seri on it ends](F18-call-to-us-with-seri-ends.md) | F07, F11 | M | Done 2026-12-27 |
| F19 | [Nobody free: Seri answers a call to us](F19-nobody-free-seri-answers.md) | F02, F05, F14, F16, F17, F18 | M | Done 2026-12-27 |
| F20 | [Rung and nobody picked up: Seri answers](F20-rung-out-seri-answers.md) | F06, F19 | M | Done 2026-12-27 |
| F21 | [An agent comes free: Seri puts them through](F21-agent-comes-free.md) | F20 | M | Done 2026-12-27 |
| F22 | [A list customer's 1 nobody took goes to Seri](F22-list-press-1-to-seri.md) | F21 | M | Done 2026-12-27 |
| F23 | [Seri's own transfer nobody took: she comes back](F23-seri-comes-back.md) | F21 | S | Done 2026-12-27 |
| F24 | [A hidden number: Seri asks for one](F24-hidden-number.md) | F20 | M | Done 2026-12-27 |
| | **F. The next-day call** | | | |
| F25 | [Who is due a next-day call, and when](F25-next-day-due.md) | F20 | M | Done 2026-12-27 |
| F26 | [The dialler places it](F26-dialler-places-it.md) | F04, F25 | M | Done 2026-12-27 |
| F27 | [What Seri says on it](F27-next-day-words.md) | F14, F23, F26 | M | Done 2026-12-27 |
| F28 | [The voicemail with the day](F28-next-day-voicemail.md) | F26 | S | Done 2026-12-27 |
| | **G. Shipping** | | | |
| F29 | [Proved on the dev number, and the deploy](F29-proved-and-deployed.md) | F01-F28, F30-F48 | S | In progress - walked to step 12, again on F47 (1766); F36-F47 from the walk; on `main` 2026-12-29 (PR #45); the deploy Jeel's |
| F30 | [Grants caught up after the deploy](F30-grants-caught-up.md) | F01 | S | Done 2026-12-27 |
| | **H. Found on the walk** (F29) | | | |
| F31 | [Seri's words on a call we placed](F31-seri-on-our-call.md) | F22, F23 | S | Done 2026-12-27 |
| F32 | [The read-back is what is kept](F32-read-back-is-what-is-kept.md) | F14, F24 | S | Done 2026-12-27 |
| F33 | [A date means the next one](F33-a-date-means-the-next-one.md) | F12 | S | Done 2026-12-27 |
| F34 | [A hidden number that is someone we hold](F34-hidden-number-known-caller.md) | F24 | S | Done 2026-12-27 |
| F35 | [The end's log line says what was saved](F35-finished-log-says-saved.md) | F18 | S | Done 2026-12-27 |
| F36 | [A time agreed before the last details is booked](F36-time-agreed-early-booked.md) | F12 | S | Done 2026-12-28 |
| F37 | [Never silent after a refused action](F37-never-silent-after-refusal.md) | F18 | S | Done 2026-12-28 |
| F38 | [Seri knows where the call stands](F38-seri-knows-where-the-call-stands.md) | F14 | S | Done 2026-12-28 |
| F39 | [A number is the whole number](F39-number-is-whole.md) | F24, F32 | S | Done 2026-12-28 |
| F40 | [A spelled name is kept as spelled](F40-spelled-name-kept.md) | F14 | S | Done 2026-12-28 |
| F41 | [Only a US number is whole, and only as said](F41-whole-number-is-us.md) | F39 | S | Done 2026-12-28 |
| F42 | [One question at a time, and the name taken named](F42-one-question-and-the-name.md) | F38 | S | Done 2026-12-28 |
| F43 | [A hidden caller's name said once or twice](F43-name-said-once.md) | F42 | S | Done 2026-12-28 |
| F44 | [Someone else on a number we hold is asked their email](F44-someone-else-asked-their-email.md) | F34 | S | Done 2026-12-28 |
| F45 | [Her own voice not heard as the caller's; the words of a time and an email listened for](F45-echo-and-hints.md) | F19 | S | Done 2026-12-28 |
| F46 | [Only a whole email; a pause partway waited through](F46-whole-email.md) | F14, F32 | S | Done 2026-12-28 |
| F47 | [Seri answers every call nobody takes, whatever any Calls switch says](F47-seri-answers-without-the-switch.md) | F19, F22, F23 | S | Done 2026-12-28 |
| F48 | [Seri's next-day call follows Taking calls, never a Calls switch](F48-next-day-call-without-the-switch.md) | F25, F26, F27, F47 | S | Done 2026-12-28 |

## The order

1. F01, then F02, F03 and F04 - texts only to SMS leads, calls only with permission.
   F05 and F06 any time. Groups A and B can ship on their own.
2. F07 and F08, then F09, F10 and F11 - Seri can be on any call; nobody is sent to
   her yet.
3. F12 to F17 - she can take details, keep them mid-call, fill the record, and the
   queue, the card and the pages show it - before any caller meets her.
4. F18 - how such a call ends; then F19 (nobody free) and F20 (rung out) turn her on
   for calls to us. Then F21 to F24.
5. F25 to F28 - the next-day call.
6. F30 - found writing F29's runbook: the grants the old code leaves out during the deploy, caught up.
7. F31 on - found on F29's walk, each built before the walk goes on.
8. F29 - every path on a real phone on the dev number, then the production runbook.

## Waiting on

| What | Blocks |
|---|---|
| Nothing - Jeel answered both open questions on 2026-12-26 | - |

## The decisions these tickets build on

Taken with Jeel on 2026-12-26 and kept in `MISSED-CALLS.md`'s Decisions table: Seri
answers in four places when nobody takes a call; a permissions list - call or text,
where from, when - checked before every text and automated call, so only SMS leads
are texted and a list customer's 2 still sends the form's link; no missed-call text
when Seri talked to them or they hung up before a time; she checks a name we hold
and asks only for what is missing; the callback at their time, "Wants a call · Tue
10 AM" until then; a list customer stays one; a hidden number asked for one; the
next-day call says the day only, waits for an agent with Taking calls on, transfers
a yes and leaves a voicemail; an agent who lets a call to us ring out is switched
off, and a lead's own agent switched off is not rung alone; Seri unable - today's line, the text if allowed, first in the queue.
