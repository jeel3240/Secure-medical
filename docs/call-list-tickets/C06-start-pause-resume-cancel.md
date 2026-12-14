# C06 · Start, pause, resume, cancel

**Goal:** anyone signed in moves a list from draft to calling, pauses and resumes it,
or cancels a draft - each recorded - and a list with nobody left to call is done by
itself.

**Why:** `CALL-LISTS.md`, "A list's life" steps 3 to 5; Jeel, 2026-12-14: anyone
signed in starts and pauses a list.

**Depends on:** C05 · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/core/call-lists.ts` (new): `LIST_STATES`, `LIST_ACTIONS` (`start`,
  `pause`, `resume`, `cancel`), and `nextListState(state, action)` - the new state,
  or the refusal `wrong_state`: start from a draft, pause from calling, resume from
  paused, cancel from a draft.
- `backend/src/db/call-lists.ts`:
  - `moveList(listId, action, by)` - the list's row locked; on `start`, the phone
    check of "in another list" run again (two drafts started one after the other
    must not call one number twice), its finds set aside as `other_list`, and
    `started_at` written; `list.started`, `list.paused`, `list.resumed` or
    `list.cancelled` with `from` and `to`, and on start the number set aside.
  - `finishDoneLists()` - a list `calling` or `paused` whose every customer is set
    aside or has a result becomes `done`, `done_at` written, `list.done` by the
    system; the worker calls it every look (C09).
- `backend/src/api/call-lists.ts`: `POST /:id/start`, `/pause`, `/resume`,
  `/cancel` - 409 `wrong_state`, 404 for no such list.
- `backend/src/core/activity.ts`: the five actions.

## Done when

- [ ] `backend/src/core/call-lists.test.ts` (new): every state with every action.
- [ ] `backend/scripts/call-lists-live-check.ts`: each move recorded with who, from
      and to; a refused move changes and records nothing; start sets aside a phone
      now in another calling list; two starts at once - one wins, one is
      `wrong_state`; `finishDoneLists` ends a list once its last customer has a
      result, and leaves one with a customer still to call.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: the four routes, 409 and 404.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/CALL-LISTS.md`, `docs/AUDIT.md` (the five actions).

## Not in this ticket

What "calling" calls (C08, C09); the buttons (C12, C13).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
