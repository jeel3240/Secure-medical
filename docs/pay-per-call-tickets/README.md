# Phase 10 tickets: pay per call

The build of `docs/PAY-PER-CALL.md`, split into small tickets; each one's state is its
row in "The tickets". Each ticket is one branch off `dev`, merged into `dev` with
`--no-ff`, with its code, its tests and every related doc in the same commit. Read
`PAY-PER-CALL.md` first, then the ticket.

**How to work a ticket:** read the ticket and every file it names; build only what
is under *Build*; tick every *Done when*; leave *Not in this ticket* alone. What was
built differently from the ticket goes under *As built* - in the ticket and in
`PAY-PER-CALL.md` - in the same commit. The ticket's row below is updated in its own
merge.

## The rules every ticket keeps

**Production keeps working.** Jeel deploys `dev` in batches, so every ticket, merged
alone, leaves production working. From E08 a deploy of `dev` turns the feature on
by itself - anyone we do not know who rings our number is made a lead - with no
setting to fill. Database changes only add: 052 and 053 widen checks, so the code
before each runs on the database after it.

**The gates.** Before a ticket is merged:

- backend: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run typecheck:scripts`;
- frontend, when touched: `npm test`, `npm run lint`, `npm run build`;
- `scripts/live-checks.sh` when any SQL changes;
- an upgrade check for a migration;
- `npm run speed` when a read of the queue or Admin > Leads changes;
- `npm run e2e` when an incoming call or a text changes;
- `npm run docs:check`;
- `docker compose build api worker`.

A ticket's *Done when* names the tests that prove it; every new test is seen to fail
on the code before the change.

**The quality bar.**

- A rule is a pure function in `core/` with unit tests; the SQL that feeds it is
  proved against a real Postgres by a live check.
- The database enforces what it can: a check for every fixed set of values.
- Nothing may be lost (`AUDIT.md`): every action writes its `activity_log` row in the
  same statement or transaction; a value that is replaced keeps what it was in that
  row.
- No real phone number in the repo, in a test or in a log line: tests use the 555
  range and the two Twilio numbers.
- Every new log event is listed in `LOGGING.md`. No `any`, no new lint exception, no
  copy of shared SQL - extend the shared piece.
- A migration has the header the others have, and named constraints.
- `twilio:configure` is never run locally with production's number
  (`TWILIO-SETUP.md`, "Before you start").

## The tickets

S is a few hours; M about a day. The *Depends on* column decides what can start.

| # | Ticket | Depends on | Size | Status |
|---|---|---|---|---|
| | **A. The number** | | | |
| E01 | [The pay-per-call numbers](E01-numbers.md) | - | S | Dropped 2026-12-22 - one number: E08 removed what it built |
| E08 | [One number: anyone we do not know](E08-one-number.md) | E04 | M | Done 2026-12-22 |
| | **B. The lead** | | | |
| E02 | [The `called_in` conversation](E02-called-in-conversation.md) | - | S | Done 2026-12-22 |
| E03 | [Called-in leads in the queue](E03-queue.md) | E02 | S | Done 2026-12-22 |
| E04 | [A stranger on the number made a lead and rung](E04-new-caller-lead.md) | E01, E02, E03 | M | Done 2026-12-22 |
| E09 | [A call-list customer calling back](E09-list-customer-calls-back.md) | E08 | M | Done 2026-12-22 |
| | **C. The screen** | | | |
| E05 | [The card and the source's words](E05-card-and-source.md) | E04 | S | Done 2026-12-22 |
| E06 | [Name and email on the lead's page](E06-name-and-email.md) | - | M | Done 2026-12-22 |
| | **D. A list customer we missed** | | | |
| E11 | [A rep calls a list customer](E11-call-a-list-customer.md) | E09 | M | Done 2026-12-24 |
| E10 | [Missed calls on the queue](E10-missed-calls-card.md) | E09, E11 | M | Done 2026-12-24 |
| E12 | [A call to us that ended before anyone took it, saved as missed](E12-call-ended-before-anyone-took-it.md) | E09, E10 | S | Done 2026-12-24 |
| | **E. Shipping** | | | |
| E07 | [Proved on the dev number, and the deploy](E07-proved-and-deployed.md) | E02-E06, E08-E11 | S | In progress - walked; E10 and E11 to walk; the production call after Jeel's deploy |

## The order

1. E01 and E02, either first.
2. E03, then E04 - the lead made, rung and missed.
3. E05 and E06, either order; E06 can start any time.
4. E08 - one number, as Jeel decided after E06: E01's setting removed, anyone we do
   not know made a lead. Then E09 - a call-list customer calling back.
5. E11, then E10 - as Jeel asked after E07's walk: a rep can call a list customer,
   then a call back nobody took shows on the queue until someone gets back to them.
6. E07 - a real phone on the dev number, then the production runbook.
7. E12 - found on production after the deploy: a call back hung up during the
   recording notice was saved answered and never shown on the Missed calls card.

## Waiting on

| What | Blocks |
|---|---|
| Nothing - the vendor sends callers to our main number, already ours | - |

## The decisions these tickets build on

Taken with Jeel on 2026-12-22 and kept in `PAY-PER-CALL.md`'s Decisions table: one
number, the main one, and no setting; a caller we hold no lead for, and no call-list
customer, made a lead, never texted the questions; everyone free rung, the first to
accept taking them; missed - the bucket's line, text, and first in the queue; a
call-list customer calling back rung the same, the card naming their list; an agent
can type a lead's name and email. On 2026-12-24: a call back nobody took on the
queue until someone gets back to them, and a rep able to call a list customer. A number of its own for pay-per-call was decided
first, and E01 built it; Jeel chose one number the same day (E08).
