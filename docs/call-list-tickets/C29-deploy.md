# C29 · Deploy

**Goal:** Phase 9 on production with list calls switched on, and the first list's
first calls and texts watched.

**Why:** Phase 9 reaches production in one deploy (the tracker's rules); until it,
`call_lists_on` keeps list calls off whatever was deployed before.

**Depends on:** C28 · **Size:** S · **Status:** In progress · **Deploy note:** this is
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
- The first real list: Seri's name on its calls - no longer typed at upload - and the
  lines as decided (`CALL-LISTS.md`, "The lines"), in the voice Leda (050).

## Done when

- [ ] Production holds the phase's migrations and code (`schema_migrations`, read by
      Jeel), `call_lists_on` `true`.
- [ ] The first list's first calls seen in the logs: placed after Seri's leads,
      answered, settled; a form text sent and a form saved, if any customer pressed
      2.
- [ ] C28's three lines not walked, seen in production's logs: a voicemail greeting
      that stays silent (the verdict and the voicemail), a 1 while every rep is on a
      call (the hold line, then rung), a lead's call with Seri due beside a list
      (hers placed first).
- [ ] The first real list's results opened in a spreadsheet app (C25).
- [ ] How long the switch to the voicemail takes, without a tunnel: the stray words
      at a voicemail's start (`CALL-LISTS.md`, "An answering machine").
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

**The build, 2026-12-17, on `dev`** (Jeel: "keep everything in dev and then main"):

- `051_call_lists_on.sql`: `call_lists_on` set to `'true'` where it is not, with
  `list_calls.switched` - `from`, the words it replaced, `to`, `via: 'migration'`, no
  person - in the file's transaction (`AUDIT.md`). A server already on is left as it
  is and nothing is recorded.
- Proved by `call-lists-upgrade-check`: 051 over 050's shape, production's - off
  before, on after, one record with what it replaced, every other setting and
  activity row as it was; the file run again over a server already on, rolled
  back, changes and records nothing. `call-lists-live-check` now finds the switch
  on after the migrations, and switches it off itself to prove `lists_off`; the
  e2e's step 28 reads it on rather than turning it on.
- `DEPLOY.md`, "Phase 9's deploy": what the deploy brings, nothing to run by hand -
  no new `.env` setting, no `twilio:configure` - what to watch, and how to stop list
  calls: Pause on a list, or a migration setting the switch off.
- `WORKFLOW.md`: 051 on `dev`, the next migration 052; `SCHEMA.md`, `CALL-LISTS.md`,
  `AUDIT.md`, `POLLER.md` and `TESTING.md` say the switch is on from the deploy.

**On `main`** since 2026-12-20, with C30 (PR #38).

**Still to do:** Jeel deploys `main`; then every box under *Done when*, seen on
production.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
