# F30 · Grants caught up after the deploy

**Goal:** A lead, a list customer or a 2 that the code from before F01 took in during
Phase 11's deploy gets the permissions its event gives, written by the worker on its
own, so nobody is left un-textable and un-callable for good.

**Why:** Found writing F29's runbook, 2026-12-27. The deploy runs `migrate` with the
new image while the old code still runs, then `up` (`DEPLOY.md`, "Deploying"). 057
fills the permissions list for everything held when it runs; every event writes its
own grants only in the new code (`recordArrival`, `createList`, `listCallResult`). So
whatever the old code takes in between the two - the worker's poll taking in a lead
from EZ Texting, the api making a lead of a caller, an upload, a 2 - has no grant,
and nothing writes one later: from `up`, every text and automated call checks the
list (F02, F04), so a lead from EZ Texting would never be texted again or called by
Seri. The window is short, about a minute, but leads arrive at any hour, and
nothing may be lost (`AUDIT.md`). A by-hand step in the runbook (stopping the
worker first) would close only the worker's half; the app catches up by itself
instead.

**Depends on:** F01 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none of its own - it is what makes 057 safe to run before the new code starts.

## Build

- `backend/src/db/permissions.ts`: `grantMissing` - each source's grants an event
  should have written and did not, by 057's rules (`arrivalGrants`'s and
  `SOURCE_GRANTS`), each dated by its event and naming it, a grant already there
  left alone (`ON CONFLICT DO NOTHING` on the once-per-event indexes); one
  `permission.caught_up` activity row per event, in the statement that writes its
  grants.
- `backend/src/core/activity.ts`: the action `permission.caught_up`.
- `backend/src/worker/index.ts`: run at the top of every cycle, before the poll and
  the opener retry - which send by the list - logged only when it wrote something.

## Done when

- [x] `backend/scripts/permissions-live-check.ts`: an arrival from EZ Texting, one
      from a call to us, an upload and a 2 written as the old code left them - none
      has a grant; caught up, each by its event's rule, dated by its event, one
      record each; a second run writes nothing; a customer with no phone and a call
      with no 2 are given nothing.
- [x] Its cost measured: 32 ms a cycle over 50,000 arrivals, all granted.

## Tests

The permissions live check.

## Docs to update in the same commit

- `docs/PERMISSIONS.md` ("Caught up", Code, Tests), `docs/AUDIT.md`,
  `docs/LOGGING.md`, `docs/DEPLOY.md` (Phase 11's deploy), `docs/MISSED-CALLS.md`,
  `docs/TESTING.md`, this tracker.

## Not in this ticket

A writer of a new kind of grant: it writes its own in its event's transaction, as
today, and adds its rule here only if it can be taken in by older code.

## As built

- **`grantMissing`** (`db/permissions.ts`): three statements, one per source, each
  inserting the missing grants and their activity rows together - arrivals by
  `CALLED_IN_SOURCE` and `SOURCE_GRANTS`, uploads dated by the list, a 2 by when it
  was pressed. Returns how many events of each it caught up.
- **The worker** runs it first in each cycle (`worker/index.ts`): `permission.caught_up`
  (warn) with the counts when it wrote any - expected once after Phase 11's deploy,
  never after; a writer that forgot its grant shows there. `permission.catch_up_failed`
  (error) when it threw - the rest of the cycle goes on.
- Checks: `permissions-live-check` 21. Timed on a scratch database of 50,000 leads,
  each arrival granted: 32 ms a run, nothing written.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
