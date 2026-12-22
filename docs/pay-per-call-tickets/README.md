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
alone, leaves production working exactly as today. With
`TWILIO_PAY_PER_CALL_NUMBERS` empty - as it is until E07 - no call makes a lead,
and a stranger hears the neutral goodbye. Database changes only add: 052 widens a
check, so the code before it runs on the database after it.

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
- No pay-per-call number in the repo, in a test or in a log line: tests use the 555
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
| E01 | [The pay-per-call numbers](E01-numbers.md) | - | S | Done 2026-12-22 |
| | **B. The lead** | | | |
| E02 | [The `called_in` conversation](E02-called-in-conversation.md) | - | S | Done 2026-12-22 |
| E03 | [Called-in leads in the queue](E03-queue.md) | E02 | S | Done 2026-12-22 |
| E04 | [A stranger on the number made a lead and rung](E04-new-caller-lead.md) | E01, E02, E03 | M | Done 2026-12-22 |
| | **C. The screen** | | | |
| E05 | [The card and the source's words](E05-card-and-source.md) | E04 | S | Done 2026-12-22 |
| E06 | [Name and email on the lead's page](E06-name-and-email.md) | - | M | Done 2026-12-22 |
| | **D. Shipping** | | | |
| E07 | [Proved on the dev number, and the deploy](E07-proved-and-deployed.md) | E01-E06 | S | To do |

## The order

1. E01 and E02, either first.
2. E03, then E04 - the lead made, rung and missed.
3. E05 and E06, either order; E06 can start any time.
4. E07 - a real phone on the dev number, then the production runbook.

## Waiting on

| What | Blocks |
|---|---|
| A pay-per-call number bought on production's Twilio account, and given to the vendor | E07's production step only |

## The decisions these tickets build on

Taken with Jeel on 2026-12-22 and kept in `PAY-PER-CALL.md`'s Decisions table: a
caller we hold no lead for, on a number of its own, made a lead in its bucket, never
texted the questions; everyone free rung, the first to accept taking them; missed -
the bucket's line, text, and first in the queue; the card "New caller · Pay per
call"; an agent can type a lead's name and email.
