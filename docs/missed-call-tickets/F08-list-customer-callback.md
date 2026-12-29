# F08 · A callback for a list customer

**Goal:** Seri can book a callback for a list customer at the time they gave; it is
done when someone gets back to them, and nothing that reads a lead's callbacks -
My Callbacks, the claim, the queue, the dashboard - counts it.

**Why:** A list customer stays a list customer (`MISSED-CALLS.md`, Decisions;
`CALL-LISTS.md`, rule 1), but their callback must be kept somewhere:
`callbacks.lead_id` is NOT NULL (001), so today a list customer can have none.

**Depends on:** - · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** a migration
that adds a column and widens a check - the code before it runs on it unchanged.

## Build

- Migration (next number): `callbacks.list_customer_id` (a foreign key); `lead_id`
  nullable, with a check that exactly one is set; a list customer's callback only
  Seri's kind (`ai_booked`, naming its call); one open per list customer (a unique
  index).
- `backend/src/db/callbacks.ts` `bookAiCallback`: books for a lead or a list
  customer; `callback.booked` names the list customer.
- Done when someone gets back to them - the Missed calls card's rule
  (`backend/src/db/missed-list-calls.ts`) - each closing it with `callback.done` in
  its transaction: a rep's call to them (`startCustomerCall`,
  `backend/src/db/list-calls.ts`), a call back taken (`takeIncomingCall`,
  `backend/src/db/calls.ts`), a 1 taken (`takeListTransfer`,
  `backend/src/db/auto-calls.ts`), their status set (`setListStatus`,
  `backend/src/db/list-customers.ts`).
- Readers of a lead's callbacks leave a list customer's alone: My Callbacks
  (`backend/src/db/callbacks.ts`), the claim (`backend/src/db/claims.ts`), the
  queue's SQL (`backend/src/db/lead-state.ts`, `backend/src/db/queue.ts`), the
  timeline (`backend/src/db/timeline.ts`), the dashboard's "callbacks due"
  (`backend/src/db/dashboard.ts`).

## Done when

- [x] `backend/scripts/callbacks-live-check.ts`: a list customer's callback booked;
      both or neither refused; a second open one refused; done by each way of
      getting back to them, recorded.
- [x] My Callbacks, the claim, the queue and the dashboard unchanged with one present
      (`callbacks-live-check.ts`, `queue-live-check.ts`, `dashboard-live-check.ts`).
- [x] `backend/scripts/list-callbacks-upgrade-check.ts` (new): every callback as it
      was.

## Tests

Live checks - the rules are the database's and the SQL's; the upgrade check.

## Docs to update in the same commit

- `docs/CALLBACKS.md`: a list customer's callback - who books it, what closes it.
- `docs/CALL-LISTS.md` ("A customer calling us back"), `docs/DASHBOARD.md`,
  `docs/SCHEMA.md`, `docs/AUDIT.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md`,
  `docs/TESTING.md`.

## Not in this ticket

Showing it on the card (F16); Seri booking it on a call (F15, F22). An agent
booking one for a list customer: not asked for.

## As built

2026-12-26. Migration 060, as the ticket, with these differences:

- **A newer time replaces an older one**: `bookAiCallback` for a list customer first
  finishes their open callback (`because: 'rebooked'`, recorded), then books -
  two statements in the caller's transaction, so the unique index never meets
  both open.
- **The form filled finishes it too** (`form_filled`, nobody's doing): the card's
  rule clears a customer whose status was set, whoever set it.
- **`finishListCustomerCallbacks`** is the one finisher, called from
  `startCustomerCall`, `takeListCallBack` (through `takeIncomingCall`),
  `takeListTransfer`, `setListStatus` and `saveFormAnswers`.
- **The lead's readers**: My Callbacks' list and counts, `updateCallback` (through
  `readCallback`) and the dashboard's team counts read `lead_id IS NOT NULL`; the
  claim, the queue, the timeline and the overview read by lead already.
- **The checks are a live check of their own**, `list-callbacks-live-check`, not
  sections of `callbacks-live-check`.
- **Seen once in the full run and not again:** `calls-live-check`'s EXPLAIN of the
  Missed calls card read another index; alone it passed three times - the
  planner's choice on a tiny table under load, a query F08 does not touch.

Proved by:
- `list-callbacks-live-check` (17, new): booked, retried, rebooked, each refusal, each
  way of getting back to them, the lead's screens - on the code before it cannot
  book one at all (`callbacks_one_party`);
- `list-callbacks-upgrade-check` (9, new);
- every live check; the backend at 2,633, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
