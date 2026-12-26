# F08 · A callback for a list customer

**Goal:** Seri can book a callback for a list customer at the time they gave; it is
done when someone gets back to them, and nothing that reads a lead's callbacks -
My Callbacks, the claim, the queue, the dashboard - counts it.

**Why:** A list customer stays a list customer (`MISSED-CALLS.md`, Decisions;
`CALL-LISTS.md`, rule 1), but their callback must be kept somewhere:
`callbacks.lead_id` is NOT NULL (001), so today a list customer can have none.

**Depends on:** - · **Size:** M · **Status:** To do · **Deploy note:** a migration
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

- [ ] `backend/scripts/callbacks-live-check.ts`: a list customer's callback booked;
      both or neither refused; a second open one refused; done by each way of
      getting back to them, recorded.
- [ ] My Callbacks, the claim, the queue and the dashboard unchanged with one present
      (`callbacks-live-check.ts`, `queue-live-check.ts`, `dashboard-live-check.ts`).
- [ ] `backend/scripts/list-callbacks-upgrade-check.ts` (new): every callback as it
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

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
