# C08 · Start, pause, resume, cancel

**Goal:** anyone signed in moves a list from draft to calling, pauses and resumes it,
or cancels a draft - each recorded - and no list starts while the server's switch is
off.

**Why:** `CALL-LISTS.md`, "A list's life" steps 3 and 4, and "When list calls go";
Jeel, 2026-12-14: anyone signed in starts and pauses a list. The review of
2026-12-14 found two lists started at the same moment could each miss the other's
customers, and call one number twice.

**Depends on:** C07 · **Size:** S · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** none -
`call_lists_on` is off until C29.

## Build

- `backend/src/core/call-lists.ts` (new): `LIST_STATES`, `LIST_ACTIONS` (`start`,
  `pause`, `resume`, `cancel`), and `nextListState(state, action)` - the new state,
  or the refusal `wrong_state`: start from a draft, pause from calling, resume from
  paused, cancel from a draft.
- `backend/src/db/call-script.ts`: `readCallListsOn(q)` - `call_lists_on` is the
  word `true`; anything else, or no row, is off. Made by C07.
- `backend/src/db/call-lists.ts`: `moveList(listId, action, by)`:
  - `start` and `resume` refused `lists_off` while `readCallListsOn` is off;
  - `start` takes a transaction-scoped advisory lock shared by every list start
    (`pg_advisory_xact_lock`, its key a named constant), then the list's row; the
    phone check of "in another list" run again, its finds set aside as
    `other_list`, and `started_at` written - so two starts at once run one after
    the other, and the second sees the first's customers;
  - `list.started`, `list.paused`, `list.resumed` or `list.cancelled` with `from`
    and `to`, and on start the number set aside.
- `backend/src/api/call-lists.ts`: `POST /:id/start`, `/pause`, `/resume`,
  `/cancel` - 409 `wrong_state` or `lists_off`, 404 for no such list.
- `backend/src/core/activity.ts`: the four actions.

## Done when

- [x] `backend/src/core/call-lists.test.ts` (new): every state with every action.
- [x] `backend/scripts/call-lists-live-check.ts`: each move recorded with who, from
      and to; a refused move changes and records nothing; start with the switch off
      refused; start sets aside a phone now in another calling list; two lists
      sharing a phone started at once from two connections - the second sets it
      aside; two starts of one list at once - one wins, one is `wrong_state`.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: the four routes, both 409s and
      404.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/CALL-LISTS.md`, `docs/AUDIT.md` (the four actions), `docs/SCHEMA.md`
(`call_lists_on`: what reads it).

## Not in this ticket

A list done by itself (C11); what "calling" calls (C10, C11); the buttons (C20,
C21).

## As built

2026-12-15. As the ticket, and:

- **`needsListsOn(action)`** (`core/call-lists.ts`) says which moves need the
  switch: start and resume. Pausing never does, so a list can always be stopped;
  the switch is read after the state, so a wrong move is `wrong_state` whatever the
  switch says.
- **`moveList`** returns `{ ok, from, to, setAside }` or the refusal - `not_found`,
  `wrong_state`, `lists_off`; the routes answer 200 with the list's summary, 409 or
  404, and log `call_list.moved` (`LOGGING.md`).
- **The start's check** is the upload's own (`OTHER_LIST_IDS`, shared), now also
  requiring a row still to call - no result.
- **The race, proved for certain:** the live check holds `LIST_START_LOCK` from a
  second connection while it starts one list, and the other list's start waits,
  then sets the shared phone aside. With the lock taken out of `moveList`, those
  checks fail; started together from one process, the two starts rarely overlapped
  and passed without it - so that version was replaced.
- **Proved:** 22 unit tests (`core/call-lists.test.ts`), 8 new route tests,
  `call-lists-live-check` 142.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
