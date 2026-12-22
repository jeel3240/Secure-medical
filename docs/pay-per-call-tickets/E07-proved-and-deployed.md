# E07 · Proved on the dev number, and the deploy

**Goal:** A real phone call to the dev number, set up as a pay-per-call number on a
laptop, rings the browser as a new caller; and the production runbook is written.

**Why:** A change that has not run is not done (CLAUDE.md, "The order of work"); the
real number is bought on production's account and never in the repo.

**Depends on:** E01-E06 · **Size:** S · **Status:** To do · **Deploy note:** the
runbook below.

## Build

- A laptop walk on the dev number, (480) 530-8582 (`TWILIO-SETUP.md`, "Testing
  locally, on the dev number"): `TWILIO_PAY_PER_CALL_NUMBERS=antibiotics:+14805308582`
  in the local `.env`; a phone we hold no lead for calls; the card, Accept, the
  lead's page, the name typed; again with nobody free - the line, the queue. A real
  text only with Jeel's OK (the EZ Texting account is shared with production).
- `docs/DEPLOY.md`: Phase 10's steps - the number bought and given to the vendor;
  `TWILIO_PAY_PER_CALL_NUMBERS` set on the server; `twilio:configure --dry-run`,
  then for real; the health check; one test call.

## Done when

- [ ] The walk on the dev number, written under *As built*.
- [ ] `docs/DEPLOY.md`'s runbook, read against the code.
- [ ] On production, after Jeel's deploy: a call to the number rings, recorded here.

## Tests

The walk - the browser, Twilio and the phone together are what no other test runs.

## Docs to update in the same commit

`docs/DEPLOY.md`, `docs/PAY-PER-CALL.md` (Status: done), this ticket and the
tracker's row.

## Not in this ticket

Anything left in `PAY-PER-CALL.md`, "Not done".

## As built

*Empty until the ticket is done.*

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
