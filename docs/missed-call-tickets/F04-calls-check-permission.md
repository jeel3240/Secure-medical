# F04 · Every automated call checks it

**Goal:** No automated call - Seri's, the robot's list call, and later the next-day
call - is placed to a phone with no call permission; the refusal is recorded, and
the dialler never picks such a phone.

**Why:** Jeel, 2026-12-26: the permissions list says who may be called as well as
texted (`MISSED-CALLS.md`, Decisions). Every automated call today has a permission
by how it came to us (F01's fill), so nothing should be refused - the check makes it
a rule, not a coincidence.

**Depends on:** F01 · **Size:** S · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** none -
F01's upgrade check proved every callable person has a call permission.

## Build

- `backend/src/db/auto-calls.ts` `startAutomatedCall`: a new refusal,
  `no_permission`, after `blocked` - `mayCallSql` on the lead's phone; recorded as
  every refusal is (`call.refused`).
- `backend/src/db/list-calls.ts` `startListCall`: the same for a list customer.
- `backend/src/db/auto-dial.ts` `leadsToCall` and `stillDue`, and
  `backend/src/db/list-dial.ts` (the list's due SQL): leave out a phone with no call
  permission.
- An agent's own call (`/voice`) is not checked: a person decides; the DNC list
  stops it as today.

## Done when

- [x] `backend/scripts/auto-calls-live-check.ts`: a lead with no call grant refused
      `no_permission`, `call.refused` recorded; with one, placed.
- [x] `backend/scripts/list-dial-live-check.ts`: a list customer with no call grant
      never due, and refused if asked.
- [x] `backend/scripts/auto-dial-live-check.ts`: `leadsToCall` leaves them out.

## Tests

Live checks against a real Postgres - the checks are SQL.

## Docs to update in the same commit

- `docs/PERMISSIONS.md`: the call check.
- `docs/AUTO-CALLS.md` (the refusals), `docs/CALL-LISTS.md` (who is due),
  `docs/AUDIT.md` (`call.refused`'s reason), `docs/TESTING.md`.

## Not in this ticket

The next-day call's own lock (F26), which uses the same check.

## As built

2026-12-26. As the ticket, with these differences:

- **The locks read the grant alone** (`callGrantedSql`), after their own DNC check,
  so `blocked` is still said first; the dialler's pick reads `mayCallSql`, the DNC
  list and the grant together, in place of its own DNC line.
- **A list customer refused `no_permission` is not stopped** - recorded, and left
  out of the pick (`LIST_DUE_PARTS.permitted`), so it is never asked again.
- **The list's refusal is proved in `list-calls-live-check`**, beside the other
  refusals of `startListCall`; `list-dial-live-check` proves the pick leaves such a
  customer out. `seedListCustomer` takes `grant: false` for it.
- **A lead with no grant is one with no arrival** - none since 045 - so the checks
  seed one so.

Proved by:
- `auto-calls-live-check` (196), `auto-dial-live-check` (131), `list-dial-live-check`
  (46), `list-calls-live-check` (80) - each new check seen to fail on the code before;
- the backend at 2,623, lint, types; every live check; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
