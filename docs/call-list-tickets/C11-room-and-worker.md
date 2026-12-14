# C11 · The room and the worker

**Goal:** each look of the dialler stops the list customers no longer due, settles
any list call left unsettled, gives the room left after Seri's leads to list
customers, and finishes the lists with nobody left - only while `call_lists_on` is
on, and whether Seri can call or not.

**Why:** Jeel, 2026-12-14: Seri's calls first, list calls after; only while reps
take calls, within the calling hours, at today's pace (`CALL-LISTS.md`, "When list
calls go"). Today `callsToPlace` (`backend/src/core/auto-dial.ts`) gives no room at
all unless Seri can call, so with her off a list would never be called. The review
of 2026-12-14 found the stops and the finish must run every look whatever the room
or the hour, or a list waits forever on a customer nobody will call.

**Depends on:** C05, C10 · **Size:** M · **Status:** To do · **Deploy note:** the
dialler changes for Seri's leads too - the e2e and `auto-dial-live-check` prove her
calls unchanged; on production watch the first look after the deploy (`auto_call.*`
in the logs).

## Build

- `backend/src/core/auto-dial.ts`: `callsToPlace` gives the room the robot's rules
  allow - free people times `auto_call_calls_per_person`, less the calls under way;
  none on hold, with Twilio's reports silent, or Twilio refusing - whether Seri can
  call or not; Seri's leads take it only when she can. `listRoom(room, placed)` -
  what is left for list calls after the leads placed this look.
- `backend/src/db/auto-dial.ts`: `dialRoom` - `calls_off` and `no_caller` become
  Seri's stops, not the room's; `listsCalling` - some list is `calling` and
  `readCallListsOn` (C08) is on.
- `backend/src/db/call-lists.ts`: `finishDoneLists(client)` - a list `calling` or
  `paused` whose every customer is set aside or has a result becomes `done`,
  `done_at` written, `list.done` by the system.
- `backend/src/db/list-dial.ts`: `settleOpenListTries(client)` - every list call with
  an outcome and no `try_settled_at` settled (`settleListTry`, C10): the net under
  every path that ends a call, whichever it was.
- `backend/src/worker/auto-calls.ts`: `dialDueLeads`, inside `withDialLock`:
  - beside `closeUnplacedCalls`, every look, whatever the hour or the room:
    `settleOpenListTries`, `stopUnreachableListCustomers` (C10), then
    `finishDoneLists`;
  - after the leads' loop, unless it broke on `notPlaced` or `unconfirmed`, and
    while `listsCalling`: the room left goes to `listCustomersToCall` with the
    look's `only`, each `stillDueListCustomer`, then placed through `placeList`
    (a dependency of `DialDeps`, filled by C12; until then, nothing placed);
  - `DialLook` gains `listPlaced`, `listStopped` and `listsDone`; `list_call.stuck`
    logged when C10's count is above 0.
- `backend/src/core/activity.ts`: `list.done`.

## Done when

- [ ] `backend/src/core/auto-dial.test.ts`: the room with Seri off; on hold, silent
      and refused still none; `listRoom` after leads placed.
- [ ] `backend/src/worker/auto-calls.test.ts`: due leads first, list calls the rest;
      Seri off - list calls get the whole room; a break on `notPlaced` places no
      list call; the switch off or no list calling - nothing more read; the stops,
      the settling and the finish run outside the calling hours and with no room.
- [ ] `backend/scripts/auto-dial-live-check.ts`: `dialRoom` gives room with Seri off
      when a list is calling; Seri's stops as before for her leads.
- [ ] `backend/scripts/list-dial-live-check.ts`: `settleOpenListTries` settles a
      call ended by `closeUnplacedCalls`; `finishDoneLists` ends a list once its
      last customer has a result, and leaves one with a customer still to call.
- [ ] `npm run e2e` passes unchanged: Seri's calls as before.

## Tests

Unit, worker, live and e2e: the dialler is shared.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Traffic": Seri's leads first, list calls after, the stops that
are Seri's, the switch), `docs/AUDIT.md` (`list.done`), `docs/LOGGING.md`,
`docs/CALL-LISTS.md`.

## Not in this ticket

Starting and placing a list call (C12).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
