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
database after it. Phase 9 reaches production in one deploy, C29.

**List calls stay off until C29.** The setting `call_lists_on` (C01) is off: no
list starts (C08) and the dialler places no list call (C11) while it is. So a deploy
of `dev` at any point before C29 rings nobody and texts nobody - the Lists page,
from C20, says list calls are off. C29's migration turns it on with the deploy.
Local work and the e2e turn it on in their own database.

**The gates.** Before a ticket is merged:

- backend: `npm test`, `npm run lint`, `npx tsc --noEmit`, `npm run typecheck:scripts`;
- frontend, when touched: `npm test`, `npm run lint`, `npm run build`;
- `scripts/live-checks.sh` when any SQL changes;
- an upgrade check for a migration;
- `npm run speed` when a read of the queue, Admin > Leads, the dialler or a list
  changes;
- `npm run e2e` when a call, the dialler, the transfer or a text changes;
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
  `activity_log` row in the same statement or transaction, naming the list customer
  (C04); a value that is replaced keeps what it was in that row. Lists, customers,
  the file's values, texts and details are never deleted or overwritten.
- A list customer is never a lead and gets one text at most, the form's link
  (`CALL-LISTS.md`, rules 1 and 2): only C17's `sendFormText` sends to their table.
- Every call settles its customer's try exactly once, from whichever path ends it
  (`calls.try_settled_at`, C02, C10, C16).
- The form's routes take no session: they check the code's shape before any query,
  are limited per address, and never log the code (C18).
- Every new log event is listed in `LOGGING.md`. Logs name a list and a customer by
  `listId` and `listCustomerId` only - never a Customer ID, a name, an email, an
  address, a number or a form's code.
- No `any`, no new lint exception, no copy of shared SQL - extend the shared piece.
- A migration has the header the others have (what, ticket, date, why, what it does
  not change), named constraints, and a "stops unless" guard wherever it changes rows
  it expects in a known state.
- Outside production only the test numbers ring (`AUTO_CALL_TEST_NUMBERS`), texts go
  through the test account only, and `twilio:configure` is never run with
  production's number (`TWILIO-SETUP.md`).

**Deploy notes.** The runbook runs the migrations before the new code starts
(`DEPLOY.md`, "Deploying"), so a ticket's code may read a column its own migration
adds. A ticket's *Deploy note* says when it needs more.

## The tickets

S is a few hours; M about a day. The numbers group the tickets by area, not by build
order: a ticket may depend on a higher-numbered one (C07 on C09). The *Depends on*
column decides what can start; "The order", below, is a suggested path through it.

| # | Ticket | Depends on | Size | Status |
|---|---|---|---|---|
| | **A. The database** | | | |
| C01 | [Migration: lists and their customers](C01-migration-lists-and-customers.md) | - | S | Done 2026-12-15 - proved under As built |
| C02 | [Migration: a call for a list customer](C02-migration-list-calls.md) | C01 | M | Done 2026-12-15 - proved under As built |
| C03 | [Migration: a customer's details and texts](C03-migration-details-and-texts.md) | C01, C02 | S | Done 2026-12-15 - proved under As built |
| C04 | [The activity log names a list customer](C04-activity-names-a-list-customer.md) | C01, C02 | M | Done 2026-12-15 - proved under As built |
| C05 | [List calls kept out of the leads' numbers](C05-list-calls-out-of-lead-numbers.md) | C02 | S | Done 2026-12-15 - proved under As built |
| | **B. The upload** | | | |
| C06 | [Reading the file](C06-reading-the-file.md) | - | S | Done 2026-12-15 - proved under As built |
| C07 | [Upload and the check](C07-upload-and-the-check.md) | C01, C06, C09 | M | Done 2026-12-15 - proved under As built |
| C08 | [Start, pause, resume, cancel](C08-start-pause-resume-cancel.md) | C07 | S | Done 2026-12-15 - proved under As built |
| C09 | [The lines](C09-the-lines.md) | C01 | S | Done 2026-12-15 - proved under As built |
| | **C. The calls** | | | |
| C10 | [Who is due](C10-who-is-due.md) | C02, C04, C08 | M | Done 2026-12-15 - proved under As built |
| C11 | [The room and the worker](C11-room-and-worker.md) | C05, C10 | M | Done 2026-12-15 - proved under As built |
| C12 | [Starting and placing a list call](C12-starting-and-placing-a-list-call.md) | C04, C10, C11 | M | Done 2026-12-15 - proved under As built |
| C13 | [The transfer's data for a list customer](C13-the-transfers-data.md) | C02, C04, C05 | M | Done 2026-12-15 - proved under As built |
| C14 | [The transfer's webhooks for a list customer](C14-the-transfers-webhooks.md) | C13 | M | Done 2026-12-15 - proved under As built |
| C15 | [The answer and the keys](C15-the-answer-and-the-keys.md) | C09, C12, C14 | M | Done 2026-12-15 - proved under As built |
| C16 | [Machines and the call's end](C16-machines-and-the-calls-end.md) | C15 | M | Done 2026-12-15 - proved under As built |
| C17 | [Press 2: the form's text](C17-press-2-the-forms-text.md) | C03, C15 | M | Done 2026-12-15 - proved under As built |
| | **D. The form** | | | |
| C18 | [The form's server side](C18-the-forms-server-side.md) | C03, C17 | M | Done 2026-12-15 - proved under As built |
| C19 | [The form page](C19-the-form-page.md) | C18 | M | Done 2026-12-16 - seen on a real phone in C28's walk, lines 2 and 9 |
| | **E. The screens** | | | |
| C20 | [The Lists page and the upload](C20-lists-page-and-upload.md) | C07, C08, C09 | M | Done 2026-12-15 - proved under As built |
| C21 | [A list's page](C21-a-lists-page.md) | C20 | M | Done 2026-12-16 - proved under As built |
| C22 | [The customer's page](C22-the-customers-page.md) | C03, C04, C21 | M | Done 2026-12-16 - proved under As built |
| C23 | [The ring for a list customer](C23-the-ring-for-a-list-customer.md) | C14, C22 | M | Done 2026-12-16 - the ring seen in C28's walk |
| C24 | [Status, email and details](C24-status-email-and-details.md) | C03, C22 | M | Done 2026-12-16 - proved under As built |
| C25 | [The results download](C25-results-download.md) | C18, C21, C24 | S | Done 2026-12-16 - the file read in C28's walk; a spreadsheet app's look moved to C29 |
| | **F. Proving it and shipping** | | | |
| C26 | [The speed check at 100,000](C26-speed-check.md) | C10, C21, C25 | S | Done 2026-12-16 - proved under As built |
| C27 | [The end-to-end script across a list](C27-end-to-end.md) | C16, C17, C18, C24, C25 | M | Done 2026-12-16 - proved under As built |
| C28 | [Every path with a real phone](C28-real-phone.md) | C19, C23, C27 | M | Done 2026-12-16 - seven lines walked; 5, 6 and 8 moved to C29 |
| C29 | [Deploy](C29-deploy.md) | C28 | S | In progress |
| | **G. Asked for since** | | | |
| C30 | [The results' columns picked at download](C30-results-columns.md) | C25 | S | Done 2026-12-20 - proved under As built |

## The order

The suggested path:

1. A (C01-C05) - the database and the activity rows, nothing on screen.
2. C06, C09, C07, C08 - a list can be uploaded, checked and started, from the API
   (the start refused while the switch is off).
3. C10, C11, C12 - who is due and placing the calls.
4. C13, C14, C15, C16, C17 - the transfer before the keys that hand "1" to it, then
   the machines and the call's end, then press 2.
5. D (C18, C19) - the form.
6. E (C20-C25) - the screens.
7. F (C26-C29). A fault C28 finds is its own ticket before C29.

## Waiting on

| What | Blocks |
|---|---|
| Nothing | The lines are decided (`CALL-LISTS.md`, "The lines"): the client's message, and the voicemail in the same words (Jeel, 2026-12-14); Seri's name on every list's calls (`LIST_CALLER_NAME`), not typed at upload (C28's walk) |

## The decisions these tickets build on

Every decision is in `CALL-LISTS.md`'s Decisions table, taken with Jeel one question
at a time on 2026-12-14: what a list call is for and the three statuses; the
client's message, word for word but the rep's name - press 1 for someone now, press
2 for the form's text; no key to stop the calls and no "remove me" on the form; the
voicemail in the message's words, the caller's name typed at upload; the form ours,
its link a month; no calls after 2; the form's fields, the address asked but not
needed, the email we hold only partly shown and no name (Jeel, 2026-12-15); the
voicemail and the next day; five tries; the robot's traffic rules with Seri's leads
first; the status only saved; the email confirmed or corrected; anyone signed in
uploads and starts; customers in a table of their own, set aside at upload and
checked again before every call; the results file with every column, phone numbers
included.
