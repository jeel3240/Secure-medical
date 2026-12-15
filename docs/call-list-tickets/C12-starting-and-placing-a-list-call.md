# C12 · Starting and placing a list call

**Goal:** a list customer the dialler picked is started under their lock - the DNC
list and the leads checked again - and placed with Twilio as a robot call, its
webhooks pointing at the list's routes.

**Why:** `CALL-LISTS.md`, rule 3: the DNC list and the leads checked under the
customer's lock right before every call; rule 4: one call under way per customer.
The review of 2026-12-14 found a list paused between the pick and the start could
still ring, unless the start holds the list's row.

**Depends on:** C04, C10, C11 · **Size:** M · **Status:** To do · **Deploy note:**
none - `call_lists_on` is off until C29, so nothing is placed on production.

## Build

- `backend/src/db/list-calls.ts` (new): `startListCall(customerId)` - one
  transaction, the customer's row locked and its list's row read
  `FOR SHARE OF call_lists`, so a pause waits for the start or the start sees the
  pause; refusals in order `not_found`, `list_not_calling`, `blocked` (the customer
  stopped `stopped_dnc`), `lead` (`stopped_lead`), `not_due`, `under_way`,
  `not_test_number`, each a `call.refused` with `reason`, `direction: 'automated'`
  and the list customer; otherwise the `calls` row with `list_customer_id` and
  `call.started`, each through `activityInsertWithCustomerSql` (C04).
- `backend/src/worker/place-auto-call.ts`: `placeListCall` - `placeAutomatedCall`
  with `automatedCallRequest` (`backend/src/integrations/twilio-calls.ts`) answering
  at `/auto/list-answer`; `linkAutomatedCall` and `failAutomatedCall` as for a
  lead's; filled into `DialDeps.placeList` (C11).
- `backend/src/integrations/twilio-calls.ts`: `automatedCallRequest` takes the
  answer path, `/auto/answer` by default.
- Log `auto_call.placed` and the stops with `listCustomerId` where it is a list call.

## Done when

- [ ] `backend/scripts/list-calls-live-check.ts` (new): each refusal of
      `startListCall` recorded, the stops written; the call row and `call.started`
      in one transaction, naming the list customer; two starts at once - one call; a
      pause committed during a start - the start refused `list_not_calling` or the
      pause waits for it, never a call after the pause.
- [ ] `backend/src/worker/auto-calls.test.ts`: a list customer placed through
      `placeList`; one never placed is closed `not_placed` and settles (C10).
- [ ] `backend/src/integrations/twilio-calls.test.ts`: the request with the list's
      answer path, voicemail detection as for a lead's.

## Tests

Live, worker and unit tests.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("How a call is placed": a list call), `docs/LOGGING.md`,
`docs/AUDIT.md` (`call.started` and `call.refused` for a list customer),
`docs/CALL-LISTS.md`.

## Not in this ticket

What the call says (C15); the transfer (C13, C14).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
