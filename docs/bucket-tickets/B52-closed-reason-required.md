# B52 · Closed's reason required

**Goal:** a Closed saved without a reason is refused - 400 `reason_required` - so
every Closed from then on says why: Sold, Not interested or Wrong number.

**Why:** B04 added the reason and the Wrap up popup that always sends one, but the
route still accepts a Closed with none, for the browsers still on the page from
before B04 while it deploys. B19 was to make it required; split off on 2026-11-30,
because Phase 8 ships in one deploy at the end (Jeel, 2026-11-30): in that deploy an
agent still on an old page would be refused a Closed. Required in the deploy after,
old pages have reloaded. Whether a new bucket starts after a Closed reads its reason
(B22): a Closed with none starts one, as for Sold (decision 5).

**Depends on:** B04, B19 · **Size:** S · **Status:** Done 2026-12-12, on production the
same day, the deploy after B46 · **Deploy note:** **a later deploy than the one carrying B04** - the Phase 8
deploy. Code only; no migration.

## Build

- `backend/src/api/lead-workspace.ts`, the disposition route: `closed` with no
  `reason` (absent, null or empty) - 400 `reason_required`, nothing saved; `dnc`
  still takes none.
- `backend/src/db/dispositions.ts`: `setDisposition`'s `reason` required for
  `closed` in its type, so no caller can leave it out.
- No migration: the rows from before B04, and any Closed the old page saved during
  the deploy, keep their null reason - they happened.

## Done when

- [x] Route test (`src/api/__tests__/dispositions.test.ts`): `reason_required` for a
      Closed with none, nothing saved; DNC without one accepted, as today.
- [x] `scripts/dispositions-live-check.ts` and `npm run e2e` pass, a reason always
      sent.

## Tests

The route test, the live check, the e2e.

## Docs to update in the same commit

`docs/AGENT-WORKSPACE.md` ("Dispositions"; "Not done" loses the line), `docs/AUDIT.md`
if the refusal is recorded, `docs/BUCKETS.md`.

## Not in this ticket

How a Closed's reason decides a new bucket (B22); Closed per conversation (B19).

## As built

- **Empty and blank count as none** - `reason_required`, not `invalid_reason` as
  before - so the agent is told what is missing rather than that a word is wrong.
  A DNC with an empty one is accepted: none.
- **`setDisposition` has two forms** - `'closed'` with a `CloseReason`, `'dnc'` with
  none - and a runtime guard before anything opens, for a caller that slips past the
  types. Every live check that closed a lead without one now gives one; the check of
  a Closed from before writes that row as it was then.
- No refusal is recorded: nothing was done (`AUDIT.md` lists actions).

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
