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

**Depends on:** C05, C10 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** the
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
  Seri's stops, not the room's; `refused` reads leads' calls only (C05), and
  `listRefused` (new) - a list call Twilio refused for our reasons within
  `REFUSED_PAUSE_MINUTES` - stops list calls only, so a list's old numbers never
  pause Seri; `listsCalling` - some list is `calling` and `readCallListsOn` (C08)
  is on.
- `backend/src/db/call-lists.ts`: `finishDoneLists(client)` - a list `calling` or
  `paused` whose every customer is set aside or has a result becomes `done`,
  `done_at` written, `list.done` by the system.
- `backend/src/db/list-dial.ts`: `settleOpenListTries()` - every list call that
  ended over a minute ago with no `try_settled_at`, each through
  `settleAutomatedCall` - which writes an empty `script_result` first, as at
  `/auto/status` - then `settleListTry` (C10); C16 makes the two one transaction.
  The minute keeps the sweep off a call `/auto/status` is settling, which writes
  the outcome and the `script_result` in two statements. The net under every path
  that ends a call, whichever it was.
- `backend/src/worker/auto-calls.ts`, `dialDueLeads`:
  - beside `closeUnplacedCalls`, before the calling hours are checked and outside
    `withDialLock` - every look, whatever the hour or the room:
    `settleOpenListTries`, `stopUnreachableListCustomers` (C10), then
    `finishDoneLists`;
  - inside `withDialLock`, after the leads' loop, unless it broke on `notPlaced` or
    `unconfirmed`, while `listsCalling` and not `listRefused`: the room left, and
    at most `auto_call_calls_per_person` a look, goes to `listCustomersToCall` with
    the look's `only`, each `stillDueListCustomer`, then placed through `placeList`
    (a dependency of `DialDeps`, filled by C12; until then, nothing placed); the
    list loop breaks on `notPlaced` or `unconfirmed` as the leads' loop does. The
    cap keeps a look short - each call is placed in turn, and the next poll and
    Seri's next look wait for it - and a free person's room from filling with list
    calls at once;
  - `DialLook` gains `listPlaced`, `listStopped` and `listsDone`; `list_call.stuck`
    logged when C10's count is above 0.
- `backend/src/core/activity.ts`: `list.done`.

## Done when

- [x] `backend/src/core/auto-dial.test.ts`: the room with Seri off; on hold, silent
      and refused still none; `listRoom` after leads placed.
- [x] `backend/src/worker/auto-calls.test.ts`: due leads first, list calls the rest,
      never more than the cap a look; Seri off - list calls get the room, to the
      cap; a break on `notPlaced` places no list call; a list call not placed ends
      the list loop; `listRefused` stops list calls and leaves Seri's; the switch
      off or no list calling - nothing more read; the stops, the settling and the
      finish run outside the calling hours and with no room.
- [x] `backend/scripts/auto-dial-live-check.ts`: `dialRoom` gives room with Seri off
      when a list is calling; Seri's stops as before for her leads; a list call's
      `not_placed` sets `listRefused` and not `refused`.
- [x] `backend/scripts/list-dial-live-check.ts`: `settleOpenListTries` settles a
      call ended by `closeUnplacedCalls`, writing its `script_result`, and leaves
      one ended seconds ago; `finishDoneLists` ends a list once its
      last customer has a result, and leaves one with a customer still to call.
- [x] `npm run e2e` passes unchanged: Seri's calls as before.

## Tests

Unit, worker, live and e2e: the dialler is shared.

## Docs to update in the same commit

`docs/AUTO-CALLS.md` ("Traffic": Seri's leads first, list calls after, the stops that
are Seri's, the switch), `docs/AUDIT.md` (`list.done`), `docs/LOGGING.md`,
`docs/CALL-LISTS.md`.

## Not in this ticket

Starting and placing a list call (C12).

## As built

2026-12-15. As the ticket, and:

- **`look.room` stays Seri's leads' room** - none when she cannot call - so every
  existing worker test and log reads as before; `callsToPlace` is the robot's room,
  whoever's, and the lists get `listRoom(total, placed)`, capped, in `look.listRoom`.
  OpenAI is still asked only when her leads have room.
- **`DialRoom` gains `listsCalling`** - a list calling and `readCallListsOn` - and
  `listRefused`, the leads' `refused` unchanged.
- **The tidying is one dependency, `tidyLists`** (`db/list-dial.ts`):
  `settleOpenListTries`, then `stopUnreachableListCustomers` and `finishDoneLists` in
  one transaction - in that order, so a stop can finish a list in the same look.
- **`stillDueListCustomer` is `placeList`'s**, asked under the customer's lock
  (C12): `ListPlaceResult` adds `skipped`, which the loop counts past. Until C12
  there is no `placeList`, and the lists' pick is not even read.
- **`DialLook` gains** `listSettled`, `listStopped`, `listsDone`, `listRoom`,
  `listDue`, `listPlaced`, `listStuck`; `worthLogging` counts the lists' work.
  `list_call.stuck` is logged when its number changes, only when the pick ran.
- **`finishDoneLists`** writes its record with `activityInsertSql`, the shared
  insert; a list's move `from` and `to` as a person's are.
- **Proved:** 20 core tests (`listRoom`; Seri off still gives room, her other stops
  stop it), 39 worker tests (13 new), `auto-dial-live-check` 130 (`listRefused`, not
  `refused`; `listsCalling` following the switch; room with every bucket's calls
  off), `list-dial-live-check` 48 (the sweep - a call closed unplaced, one with no
  result, one ended seconds ago left - and the finish), and the e2e unchanged.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
