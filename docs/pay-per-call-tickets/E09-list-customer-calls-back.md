# E09 · A call-list customer calling back

**Goal:** A call-list customer who rings our number rings every agent who is free.
The card names them and their list, Accept opens their customer page, and they
stay a list customer, never a lead.

**Why:** Jeel, 2026-12-22: "if it is in list and they call back means they want to
talk then we transfer to available agent but in dashboard on popup we show that
from where it belong like that list". The robot's list calls show our number, and
until now a customer ringing it back heard the goodbye (`CALL-LISTS.md`, "Not
done").

**Depends on:** E08 · **Size:** M · **Status:** Done 2026-12-22 - proved under As built ·
**Deploy note:** migration 053, by the usual runbook.

## Build

- Migration 053: an inbound call may name a list customer - the checks that keep a
  list customer's call automated widened to inbound - and never settles a try.
- `backend/src/db/calls.ts` `startIncomingCall`: no lead, and the number is a list
  customer's (the newest list's, if in several): an inbound `calls` row for the
  customer and `call.incoming`, naming them; everyone free rings, or missed at once.
- The ring for a list customer (`backend/src/integrations/twilio.ts`): their name,
  their list and the call's id, never their number, as a pressed 1's ring carries.
- `/incoming/claim` and `/incoming/after` for such a call: the first to accept
  takes the call. There is no lead to claim. Missed: the neutral line, no text
  (`CALL-LISTS.md`, rule 2), recorded against the customer.
- On the card (`frontend/src/lib/caller-context.ts`,
  `frontend/src/layout/IncomingCall.tsx`): "List · calling back", their name and
  list. Accept opens `/lists/customers/:id?call=<callId>`. The note box after the
  call saves to the customer's notes.

## Done when

- [x] An upgrade check: 053 over 052's database, every call kept.
- [x] `backend/scripts/calls-live-check.ts`:
      - a list customer ringing rings everyone free;
      - the call is the customer's, and the first accept takes it;
      - missed: no text, no lead, their try untouched;
      - in two lists: the newest's;
      - asked again: one call.
- [x] `api/__tests__/calls.test.ts`: the ring's parameters - no number; missed, the
      neutral line.
- [x] The frontend's tests: the card's line and list, Accept opening their page.
- [x] The e2e: a list customer rings back and is taken.

## Tests

Live checks for the call and the claim; route and page tests; the e2e.

## Docs to update in the same commit

- `docs/CALL-LISTS.md`: the "Not done" line moved to History, and how a customer
  calling back is rung.
- `docs/INCOMING-CALLS.md`, `docs/SCHEMA.md` (053), `docs/AUDIT.md`.
- `docs/PAY-PER-CALL.md` and this tracker.

## Not in this ticket

A list customer's call settling a try, or setting their status - the agent does
that on their page, as after a pressed 1.

## As built

2026-12-22. As the ticket, with these additions:

- **053 changes two checks.** `calls_list_call_is_automated` becomes
  `calls_list_call_automated_or_inbound`. `calls_try_settled_only_list` keeps a
  settled try to the robot's calls.
- **Three readers now take only the robot's calls**: the try's settle
  (`settleListTry`), its sweep (`settleOpenListTries`), and the stuck count. Without
  that, a call back would have been counted as a try with a result. The results
  file's Last Call is the robot's last too.
- **The robot's call to them still under way leaves a call back the goodbye**,
  recorded with `because: 'list_call_under_way'`. One list call is under way per
  customer at a time (`calls_one_list_call_under_way`).
- **On their page:**
  - the call back shows in Calls as "Called us · ringing", "· nobody free" or
    "· taken by Maya" (the page's calls carry `direction`);
  - their history reads "Called us", "Called us · nobody free" and "Called us ·
    taken by a rep".
- **The card's line is `listContext(callBack)`**: "List · calling back".

Proved by:
- `calls-live-check` at 200: rung as hers, the newest list's; asked again, one call;
  taken by the first, the second refused; answered with no try counted; missed, no
  try and no text; the robot's call under way, the goodbye;
- `list-call-backs-upgrade-check` (8);
- the e2e at 263: Cal rings back and Maya takes it;
- the route tests: the ring's parameters, no number; missed, the neutral line; the
  claim logged by the customer;
- the speed check at 50,000 leads and a 100,000-customer list, against E03's run on
  the same laptop: the pick of who is due 26.6 and 26.4 ms, the results file 398 and
  368 ms, the rest within noise;
- the frontend's tests, and the rest of the gates.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
