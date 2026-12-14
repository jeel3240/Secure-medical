# C02 · Migration: a call for a list customer

**Goal:** a `calls` row can belong to a list customer instead of a lead, and every
piece of code that reads `calls` still works with one in the table.

**Why:** the surveys of 2026-12-14 found that who is busy, the hold line, the robot's
room, recordings and every call's end read `calls` (`CALL-LISTS.md`, "What a list
call shares with Seri's"). A list call in the same table gets all of it, rather than
a second table every one of them would have to read. Today `calls.lead_id` is
`NOT NULL` (001) and an automated call must have a conversation
(`calls_automated_has_conversation`, 030).

**Depends on:** C01 · **Size:** M · **Status:** To do · **Deploy note:** relaxes a
`NOT NULL` and adds columns and checks every existing row already meets; the code
before it always writes a lead, so it runs unchanged.

## Build

- **Migration** `backend/src/db/migrations/048_list_calls.sql`:
  - `calls.lead_id` loses `NOT NULL`;
  - `calls.list_customer_id` (references `list_customers`);
  - `calls_one_party`: exactly one of `lead_id` and `list_customer_id`;
  - `calls_list_call_is_automated`: a list call's `direction` is `automated`;
  - `calls_automated_has_conversation` replaced by `calls_automated_has_source`: an
    automated call has a conversation or a list customer; and
    `calls_list_call_no_conversation`: never both;
  - `calls_list_call_not_seri`: a list call has no `ai_started_at`;
  - `calls.key_pressed` (`calls_key_pressed_known`: `1`, `2`) and `calls.pressed_at`,
    set together, only on a list call (`calls_key_only_list`);
  - `calls.try_settled_at` - when the call settled its customer's try - only on a
    list call (`calls_try_settled_only_list`); C10 writes it once;
  - `calls_one_list_call_under_way`: unique on `list_customer_id` where `outcome IS
    NULL`. It has no time limit: a call whose Twilio record never comes holds it
    until the left-open sweep (`callsLeftOpen`, `backend/src/db/calls.ts`) or
    `closeUnplacedCalls` closes it - said in the migration's header and in
    `SCHEMA.md`;
  - `calls_list_customer_idx` on `list_customer_id` where it is set.
- **Every reader of `calls` checked for a row with no lead**, one by one:
  `ai/answer.ts`, `ai/health.ts`, `ai/relay-store.ts`, `db/admin-overview.ts`,
  `db/auto-calls.ts`, `db/auto-dial.ts`, `db/buckets.ts`, `db/call-script.ts`,
  `db/callbacks.ts`, `db/calls.ts`, `db/dashboard.ts`, `db/hold-offers.ts`,
  `db/lead-state.ts`, `db/lead-texts.ts`, `db/presence.ts`, `db/timeline.ts`,
  `db/transcripts.ts`, `worker/send-waiting-openers.ts`. A read that inner-joins
  `leads` leaves a list call out by itself - said in a comment where it matters.
- **`tsc` cannot prove this:** the row types of SQL reads are written by hand. Each
  hand-written generic that holds a `lead_id` a list call can reach is listed under
  *As built* and widened to `number | null`, or its read says
  `lead_id IS NOT NULL` - among them `pool.query<{ lead_id: number }>` in
  `finishCall` (`db/calls.ts`), `LockedCall.lead_id` behind `inCallLock`
  (`db/auto-calls.ts`), and the call read in `takeTransfer`. What each count
  *means* for list calls is C05's.
- `backend/scripts/seed.ts`: `seedListCall(db, listCustomerId, { outcome?, ... })`.

## Done when

- [ ] `backend/scripts/calls-live-check.ts`: a list call goes in; each new check
      refuses its bad row, named - both parties, neither, a list call not
      automated, with a conversation, with Seri, a key or a settled try on a lead's
      call, a key not 1 or 2, a second list call under way for the same customer.
- [ ] `backend/scripts/list-calls-upgrade-check.ts` (new): 048 over 047's shape with
      calls of every direction - every row as it was; an automated call with a lead
      and a conversation still goes in, one with a lead and no conversation still
      refused.
- [ ] Each path that reads a call - `finishCall`, the verdict (`actOnVerdict`), the
      hold check, `takeTransfer`, `settleAutomatedCall` - run once against a seeded
      list call in its live check, and none throws or writes a lead: the proof `tsc`
      cannot give. Every live check passes with a list call seeded beside the
      leads' calls in `calls-live-check`, `presence-live-check`,
      `hold-offers-live-check`, `timeline-live-check`, `dashboard-live-check` and
      `auto-dial-live-check` (each read's answer for the leads unchanged).

## Tests

The live checks and the upgrade check.

## Docs to update in the same commit

`docs/SCHEMA.md` (`calls`: the columns, the checks, the index and its missing time
limit), `docs/WORKFLOW.md` ("Where the files stand"), `docs/AUTO-CALLS.md` ("Data":
a robot call is a lead's or a list customer's), `docs/CALL-LISTS.md`.

## Not in this ticket

Which counts include list calls (C05); the activity rows that name a call's party
(C04); placing one (C12); its webhooks (C14, C15, C16).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
