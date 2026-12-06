# B46 · Deploy, the switch-over watched

**Goal:** Phase 8 Part 1 reaches production with the antibiotics bucket working
exactly as before, and the switch-over watched.

**Why:** the switch-over moves every contact in the live antibiotics group; it is done
once, on the client's account, so it is watched, as A22 was for Seri.

**Depends on:** B45 · **Size:** S · **Status:** To do · **Deploy note:** this is the
deploy.

## Build

A runbook in this ticket, filled in as it is done:

- which migrations are new on production, from `schema_migrations`;
- B02's order: build, migrate, then `up -d`;
- B13's columns drop only in a deploy after B11's, B14's and B23's - checked;
- the client's OK for the second group, "Antibiotics - In app", on record
  (`BUCKETS.md`, Decisions, 2026-12-02 and 2026-12-03);
- health's `groups` check ok once the worker's first cycle has filled antibiotics'
  main group from `EZT_GROUP` - `bucket.group_set` in the activity log, `via:
  'environment'`; a `bucket.group_not_filled` in the log means the server's
  `EZT_GROUP` names no group of exactly that name;
- watched (`DEPLOY.md`, "The switch-over"): `poll.tick` with `switchingOver` and
  `fromBefore` each cycle - and `lagging`, the list catching up with the last
  cycle's moves, those people left alone (B56) - then `bucket.switched_over` - the
  counts moved and taken in, and in the activity log the old checkpoint's value;
  no text to anyone from before, then or in the reads after it; the Antibiotics group
  empty of old contacts; the first new lead taken in, texted and moved; health
  green; the queue and Admin > Leads as before;
- Seri not switched while it deploys - the old code's `npm run ai-agent` is not
  carried over once 039 has run (`DEPLOY.md`, "Seri, the AI agent"); after it,
  antibiotics' calls on - 044 joined her switch into it (B58): its
  `bucket.switches_joined` in the activity log, `callsOn` and `seriOn` both true,
  `callsOnNow` true - and her switch from then on `npm run bucket -- calls` or the
  Calls card;
- `EZT_GROUP` left in the server's `.env`: B55 removes it, with the checkpoint and
  the overlap setting, in the deploy after this one;
- no second bucket row until the gate is met (the tracker).

## Done when

- [ ] Each runbook line ticked with its date and what was seen.

## Tests

What production shows, recorded.

## Docs to update in the same commit

This ticket; `docs/DOCS.md` ("The phases", Phase 8's row); `docs/WORKFLOW.md`
("Where the files stand"); `docs/DEPLOY.md` (the buckets' switches); `docs/BUCKETS.md`
(its Status line).

## Not in this ticket

The second bucket (B47-B49).

## As built

*Empty until the ticket is done.*

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
