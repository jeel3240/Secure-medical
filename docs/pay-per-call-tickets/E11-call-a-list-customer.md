# E11 · A rep calls a list customer

**Goal:** A Call button on a list customer's page places a call from the browser,
as on a lead's page. The call is the customer's, recorded and checked against the
do-not-call list, shows in their Calls as "Called by Maya", and is never a try.

**Why:** Jeel, 2026-12-24: a list customer who rang back and was missed must be
called back (E10's card), and until now only the robot could call one - their page
had no Call button, and the database allowed a list customer's call only from the
robot or from them (`calls_list_call_automated_or_inbound`, 053).

**Depends on:** E09 · **Size:** M · **Status:** Done 2026-12-24 - proved under As built · **Deploy note:** migration
054, by the usual runbook.

## Build

- Migration 054: `calls_list_call_automated_or_inbound` dropped - a list customer's
  call may be any of the three directions now, an agent's outbound one included.
  The checks that keep a list call's shape stay: no conversation, never Seri's, a
  try only the robot's, one call under way per customer
  (`calls_one_list_call_under_way`), and an outbound call has its agent
  (`calls_outbound_has_agent`).
- `backend/src/db/calls.ts`: `startCustomerCall({ callSid, listCustomerId,
  agentId })`, in one transaction with the customer's row locked - refused when
  the customer is not found, has no phone, the number is on the DNC list, a call to
  them is under way, or the agent's account is not active; each refusal is
  `call.refused` naming the customer, as a lead's is. Otherwise an outbound `calls`
  row naming the customer and the agent, and `call.started` naming the customer.
  Twilio asking again with the same CallSid connects again and records nothing
  more. Anyone signed in may call: a list customer is held by nobody.
- `backend/src/core/calls.ts`: the refusals and what the agent hears for each.
- `backend/src/api/twilio-webhooks.ts` `/voice`: `listCustomerId` in place of
  `leadId` places the customer's call - the same `dialTwiml`: the caller ID, the
  recording and its notice, the machine check, `/status`.
- `backend/src/db/list-customers.ts` `listCustomerPage`: the customer's `blocked`,
  for the button.
- `frontend/src/lib/calling.ts` `placeCall`: a lead or a list customer.
  `frontend/src/pages/workspace/useLeadCall.ts`: the same, so one hook calls
  either. `frontend/src/pages/workspace/CallControl.tsx`: takes what it checks -
  the DNC flag, whether the viewer may call - not a lead.
- `frontend/src/pages/ListCustomerPage.tsx`: the Call button in the header, off with
  its reason when the number is blocked, there is no phone, or calling is not set
  up; the call bar (`CallBar.tsx`), its note saved to the customer, as after a 1.
- `frontend/src/pages/lists/words.ts`: an outbound call - "Called by Maya", with how
  it ended.

## Done when

- [x] An upgrade check: 054 over 053's database, every call kept; an agent's call to
      a list customer accepted after, and its agent still required.
- [x] `backend/scripts/calls-live-check.ts`:
      - a rep's call to a list customer: its row and `call.started`, naming them;
      - asked again: one call;
      - refused, each with `call.refused`: not found, no phone, the DNC list, a call
        under way, an inactive account;
      - the robot never calls them while it is under way; it ends with no try counted
        and no text.
- [x] `api/__tests__/calls.test.ts` (or the webhook's test): `/voice` with
      `listCustomerId` dials the customer; a refusal says why.
- [x] The frontend's tests: the button and its reasons, `placeCall`'s parameter, the
      call's words.
- [x] The e2e: Maya calls Cal from his page.

## Tests

Live checks for the call and its refusals; route and page tests; the e2e.

## Docs to update in the same commit

- `docs/CALL-LISTS.md`: "The customer's page" - Call; their calls.
- `docs/TWILIO.md` (`/voice`), `docs/SCHEMA.md` (054), `docs/AUDIT.md` (`call.started`
  and `call.refused` naming a customer), `docs/LOGGING.md`.
- `docs/PAY-PER-CALL.md`, `docs/WORKFLOW.md` (054), `docs/DEPLOY.md` and this
  tracker.

## Not in this ticket

The queue's card (E10). Texting a list customer from their page. A rep's call
setting their status - the rep does that on their page, as after a 1.

## As built

2026-12-24. As the ticket, with these differences:

- **`startCustomerCall` is in `backend/src/db/list-calls.ts`, not `db/calls.ts`.**
  It reads `LIST_DUE_PARTS` (`db/list-dial.ts`) - the DNC list, a lead's number and
  a call under way, as the robot's start reads them - and `list-dial.ts` reaches
  `db/calls.ts` through `db/auto-calls.ts`, so importing it there would make a
  cycle. The voice webhook loads it lazily (`customerCalls()`).
- **One more refusal: the number is a lead's now.** `CALL-LISTS.md`'s rule 3 checks
  the leads before every call to a list customer; such a number is the lead's to
  call, from its page. Rules 4 and 9 now say what a rep's call keeps: never a try;
  and outside production the robot rings only the test numbers, while a rep's call
  is a person's choice, as a lead's is.
- **Twilio asking again** finds its own call under way: it connects again before
  the under-way check, and records nothing more.
- **`CallControl` takes `onDncList` and `mine`**, not a lead, plus `party` for its
  tooltip ("The customer will see ...") and `noPhone`. `useLeadCall` and `placeCall`
  take a lead's id or `{ listCustomerId }` (`callParams`).
- **The page leaves the call bar room** - `list-page--call-bar`, as
  `workspace--call-bar` - also under an answered incoming call's bar.
- **In their Calls:** "Called by Maya · answered", "· no answer", "· calling now".

Proved by:
- `calls-live-check` at 220: placed, theirs and the rep's, `call.started` naming
  them; asked again, one call and one record; a second rep while under way refused,
  and the robot - not due, its start refused; over, no try and no text; refused not
  found, no phone, the DNC list, an inactive account, a lead's number; the page's
  `blocked`; an outbound list call still needs its agent;
- `list-calls-by-reps-upgrade-check` (9);
- `calls.test.ts` at 87: `/voice` with `listCustomerId` dials them with the same
  recording and checks; each refusal's sentence; a lead named too wins; a database
  failure - six of them failing on the code before;
- the frontend at 730: Call on, pressed with their id, off for the DNC list, no phone
  and calling off; `placeCall`'s parameter; the words;
- the e2e at 265: Maya calls Cal from his page;
- lint, types and the builds.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
