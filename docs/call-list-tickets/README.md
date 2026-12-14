# Phase 9 tickets: call lists

The build of `docs/CALL-LISTS.md`, split into small tickets; each one's state is its
row in "The tickets". Each ticket is one branch off `dev`, merged into `dev` with
`--no-ff`, with its code, its tests and every related doc in the same commit. Read
`CALL-LISTS.md` first, then the ticket.

**How to work a ticket:** read the ticket and every file it names; build only what
is under *Build*; tick every *Done when*; leave *Not in this ticket* alone. What was
built differently from the ticket goes under *As built* - in the ticket and in
`CALL-LISTS.md` - in the same commit. The ticket's row below is updated in its own
merge.

## The rules every ticket keeps

**Production keeps working.** Jeel deploys `dev` to production in batches, so every
ticket, merged alone, leaves production working exactly as today: Seri's calls, the
queue and the texts untouched. Database changes only add - a new table, a new
column, a constraint relaxed - so the code before a migration still runs on the
database after it. Phase 9 reaches production in one deploy, C20. The Lists menu item
appears with C12: a deploy of `dev` between C12 and C18 shows a page whose lists are
not yet called, so it waits on Jeel's word.

**The gates.** Before a ticket is merged:

- backend: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run typecheck:scripts`;
- frontend, when touched: `npm test`, `npm run lint`, `npm run build`;
- `scripts/live-checks.sh` when any SQL changes;
- an upgrade check for a migration;
- `npm run speed` when a read of the queue, Admin > Leads, the dialler or a list
  changes;
- `npm run e2e` when a call, the dialler or the transfer changes;
- `npm run docs:check`;
- `docker compose build api worker`.

A ticket's *Done when* names the tests that prove it; every new test is seen to fail
on the code before the change.

**The quality bar.**

- A rule is a pure function in `core/` with unit tests; the SQL that feeds it is
  proved against a real Postgres by a live check. No rule lives only in SQL.
- The database enforces what it can: a foreign key for every link, a unique index for
  every "only one", a check for every fixed set of values.
- Nothing may be lost (`AUDIT.md`): every action a person or the app takes writes its
  `activity_log` row in the same statement or transaction; a value that is replaced
  keeps what it was in that row. Lists, customers and the file's values are never
  deleted or overwritten.
- A list customer is never texted and never a lead (`CALL-LISTS.md`, rules 1 and 2):
  no ticket gives anything that sends a text a way to read their table.
- Every new log event is listed in `LOGGING.md`. Logs name a list and a customer by
  `listId` and `listCustomerId` only - never a Customer ID, a name, an email or a
  number.
- No `any`, no new lint exception, no copy of shared SQL - extend the shared piece.
- A migration has the header the others have (what, ticket, date, why, what it does
  not change), named constraints, and a "stops unless" guard wherever it changes rows
  it expects in a known state.
- Outside production only the test numbers ring (`AUTO_CALL_TEST_NUMBERS`), and
  `twilio:configure` is never run with production's number (`TWILIO-SETUP.md`).

**Deploy notes.** The runbook runs the migrations before the new code starts
(`DEPLOY.md`, "Deploying"), so a ticket's code may read a column its own migration
adds. A ticket's *Deploy note* says when it needs more.

## The tickets

S is a few hours; M about a day. The numbers group the tickets by area, not by build
order: a ticket may depend on a higher-numbered one (C05 on C07, C10 on C11). The
*Depends on* column decides what can start; "The order", below, is a suggested path
through it.

| # | Ticket | Depends on | Size | Status |
|---|---|---|---|---|
| | **A. The database** | | | |
| C01 | [Migration: lists and their customers](C01-migration-lists-and-customers.md) | - | S | To do |
| C02 | [Migration: a call for a list customer](C02-migration-list-calls.md) | C01 | M | To do |
| C03 | [List calls kept out of the leads' numbers](C03-list-calls-out-of-lead-numbers.md) | C02 | S | To do |
| | **B. The upload** | | | |
| C04 | [Reading the file](C04-reading-the-file.md) | - | S | To do |
| C05 | [Upload and the check](C05-upload-and-the-check.md) | C01, C04, C07 | M | To do |
| C06 | [Start, pause, resume, cancel](C06-start-pause-resume-cancel.md) | C05 | S | To do |
| C07 | [The lines](C07-the-lines.md) | C01 | S | To do |
| | **C. The calls** | | | |
| C08 | [Who is due](C08-who-is-due.md) | C02, C06 | M | To do |
| C09 | [Placing list calls after Seri's](C09-placing-list-calls.md) | C03, C06, C08 | M | To do |
| C10 | [The call: the message and its keys](C10-the-call.md) | C07, C08, C09, C11 | M | To do |
| C11 | [The transfer for a list customer](C11-the-transfer.md) | C02, C03 | M | To do |
| | **D. The screens** | | | |
| C12 | [The Lists page and the upload](C12-lists-page-and-upload.md) | C05, C06, C07 | M | To do |
| C13 | [A list's page](C13-a-lists-page.md) | C12 | M | To do |
| C14 | [The ring and the customer's page](C14-ring-and-customer-page.md) | C11, C13 | M | To do |
| C15 | [Status and email](C15-status-and-email.md) | C14 | M | To do |
| C16 | [The results download](C16-results-download.md) | C13, C15 | S | To do |
| | **E. Proving it and shipping** | | | |
| C17 | [The speed check at 100,000](C17-speed-check.md) | C08, C13, C16 | S | To do |
| C18 | [The end-to-end script across a list](C18-end-to-end.md) | C10, C15, C16 | M | To do |
| C19 | [Every path with a real phone](C19-real-phone.md) | C18 | M | To do |
| C20 | [Deploy](C20-deploy.md) | C19 | S | To do |

## The order

The suggested path:

1. A (C01-C03) - the database, nothing on screen.
2. C04, C07, C05, C06 - a list can be uploaded, checked and started, from the API.
3. C08, C11, C09, C10 - the calls, the transfer before the call that hands "1" to it.
4. D (C12-C16) - the screens.
5. E (C17-C20). A fault C19 finds is its own ticket before C20.

## Waiting on

| What | Blocks |
|---|---|
| The client: the message's words | Nothing in the build - the uploader writes each list's lines, the defaults stand in (C07); the first real list on production (C20) |

## The decisions these tickets build on

Every decision is in `CALL-LISTS.md`'s Decisions table, taken with Jeel one question
at a time on 2026-12-14: what a list call is for and the three statuses; the message
and press 1, press 9 to stop; the voicemail and the next day; five tries; the robot's
traffic rules with Seri's leads first; the status only saved; the email confirmed or
corrected; anyone signed in uploads and starts; customers in a table of their own,
set aside at upload and checked again before every call; the results file with every
column, phone numbers included.
