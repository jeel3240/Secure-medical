# C20 · Deploy

**Goal:** Phase 9 on production, and the first list's first calls watched.

**Why:** Phase 9 reaches production in one deploy (the tracker's rules).

**Depends on:** C19 · **Size:** S · **Status:** To do · **Deploy note:** this is
the deploy: Jeel merges `dev` into `main` and runs it.

## Build

- `docs/DEPLOY.md`: the deploy - the migrations before the new code, as every deploy
  (`DEPLOY.md`, "Deploying"); what to watch: the first look with a list calling
  (`auto_call.*`), Seri's calls placed first, the first list call's answer, key and
  end.
- The first real list: its lines in the client's words, from the "Waiting on" in the
  tracker.

## Done when

- [ ] Production holds the phase's migrations and code (`schema_migrations`, read by
      Jeel).
- [ ] The first list's first calls seen in the logs: placed after Seri's leads,
      answered, settled.
- [ ] `CALL-LISTS.md`'s Status says done, with the evidence.

## Tests

Watching production.

## Docs to update in the same commit

`docs/DEPLOY.md`, `docs/WORKFLOW.md` ("Where the files stand"),
`docs/CALL-LISTS.md` (Status; what only mattered while building moved to History),
`docs/DOCS.md` ("The phases").

## Not in this ticket

A list customer calling back (`CALL-LISTS.md`, "Not done").

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
