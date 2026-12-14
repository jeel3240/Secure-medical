# C29 · Deploy

**Goal:** Phase 9 on production with list calls switched on, and the first list's
first calls and texts watched.

**Why:** Phase 9 reaches production in one deploy (the tracker's rules); until it,
`call_lists_on` keeps list calls off whatever was deployed before.

**Depends on:** C28 · **Size:** S · **Status:** To do · **Deploy note:** this is
the deploy: Jeel merges `dev` into `main` and runs it.

## Build

- **Migration** `backend/src/db/migrations/0NN_call_lists_on.sql` (the next free
  number): `call_lists_on` set to `true`, with its header - what, this ticket, why;
  it runs with the deploy's migrations, so the switch turns on by itself.
- `docs/DEPLOY.md`: the deploy - the migrations before the new code, as every deploy
  (`DEPLOY.md`, "Deploying"); what to watch: the first look with a list calling
  (`auto_call.*`), Seri's calls placed first, the first list call's answer, key and
  end, the first form text (`list_text.*`) and the first form saved
  (`list_form.saved`); how to switch list calls off again - a migration setting it
  `false`.
- The first real list: its lines in the client's words; the voicemail, goodbye and
  form text from the client if they have sent them, else the defaults.

## Done when

- [ ] Production holds the phase's migrations and code (`schema_migrations`, read by
      Jeel), `call_lists_on` `true`.
- [ ] The first list's first calls seen in the logs: placed after Seri's leads,
      answered, settled; a form text sent and a form saved, if any customer pressed
      2.
- [ ] `CALL-LISTS.md`'s Status says done, with the evidence.

## Tests

Watching production.

## Docs to update in the same commit

`docs/DEPLOY.md`, `docs/WORKFLOW.md` ("Where the files stand"), `docs/SCHEMA.md`
(`call_lists_on`), `docs/CALL-LISTS.md` (Status; what only mattered while building
moved to History), `docs/DOCS.md` ("The phases").

## Not in this ticket

A list customer calling back (`CALL-LISTS.md`, "Not done").

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
