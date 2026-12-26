# F04 · Every automated call checks it

**Goal:** No automated call - Seri's, the robot's list call, and later the next-day
call - is placed to a phone with no call permission; the refusal is recorded, and
the dialler never picks such a phone.

**Why:** Jeel, 2026-12-26: the permissions list says who may be called as well as
texted (`MISSED-CALLS.md`, Decisions). Every automated call today has a permission
by how it came to us (F01's fill), so nothing should be refused - the check makes it
a rule, not a coincidence.

**Depends on:** F01 · **Size:** S · **Status:** To do · **Deploy note:** none -
F01's upgrade check proved every callable person has a call permission.

## Build

- `backend/src/db/auto-calls.ts` `startAutomatedCall`: a new refusal,
  `no_permission`, after `blocked` - `MAY_CALL_SQL` on the lead's phone; recorded as
  every refusal is (`call.refused`).
- `backend/src/db/list-calls.ts` `startListCall`: the same for a list customer.
- `backend/src/db/auto-dial.ts` `leadsToCall` and `stillDue`, and
  `backend/src/db/list-dial.ts` (the list's due SQL): leave out a phone with no call
  permission.
- An agent's own call (`/voice`) is not checked: a person decides; the DNC list
  stops it as today.

## Done when

- [ ] `backend/scripts/auto-calls-live-check.ts`: a lead with no call grant refused
      `no_permission`, `call.refused` recorded; with one, placed.
- [ ] `backend/scripts/list-dial-live-check.ts`: a list customer with no call grant
      never due, and refused if asked.
- [ ] `backend/scripts/auto-dial-live-check.ts`: `leadsToCall` leaves them out.

## Tests

Live checks against a real Postgres - the checks are SQL.

## Docs to update in the same commit

- `docs/PERMISSIONS.md`: the call check.
- `docs/AUTO-CALLS.md` (the refusals), `docs/CALL-LISTS.md` (who is due),
  `docs/AUDIT.md` (`call.refused`'s reason), `docs/TESTING.md`.

## Not in this ticket

The next-day call's own lock (F26), which uses the same check.

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
