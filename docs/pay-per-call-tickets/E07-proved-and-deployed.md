# E07 · Proved on the dev number, and the deploy

**Goal:** A real phone call to the dev number from a phone we hold no lead for rings
the browser as a new caller, and a call-list customer's rings as theirs; and the
production runbook is written.

**Why:** A change that has not run is not done (CLAUDE.md, "The order of work").

**Depends on:** E02-E06, E08-E11 · **Size:** S · **Status:** In progress - walked on
the dev number 2026-12-22; E10 and E11 to walk; the call on production after Jeel's deploy · **Deploy
note:** `DEPLOY.md`, "Phase 10's deploy".

## Build

- A laptop walk on the dev number, (480) 530-8582 (`TWILIO-SETUP.md`, "Testing
  locally, on the dev number"):
  - A phone we hold no lead for calls. Check the card, Accept, the lead's page and
    typing the name. Call again with nobody free: the line, the queue.
  - A list customer's number calls: the card names the list, and Accept opens
    their page.
  - A real text only with Jeel's OK: the EZ Texting account is shared with
    production.
- `docs/DEPLOY.md`: Phase 10's steps.
  - Migrations 052 and 053, by the usual runbook. Nothing to set.
  - After the deploy, one test call from a phone we hold no lead for.

## Done when

- [x] The walk on the dev number, written under *As built*.
- [x] `docs/DEPLOY.md`'s runbook, read against the code.
- [ ] E10 and E11 on the dev number: a list customer's call back let ring out shows
      on the queue's card; Call on their page rings the phone; the card clears.
- [ ] On production, after Jeel's deploy: a call from a phone we hold no lead for
      rings, recorded here.

## Tests

The walk - the browser, Twilio and the phone together are what no other test runs.

## Docs to update in the same commit

`docs/DEPLOY.md`, `docs/PAY-PER-CALL.md` (Status: done), this ticket and the
tracker's row.

## Not in this ticket

Anything left in `PAY-PER-CALL.md`, "Not done".

## As built

**2026-12-22, the walk.** Jeel's phone, the laptop, the dev number. Only incoming
calls were walked, so they need only the webhooks: an ngrok tunnel straight to the
api on 3000 as `PUBLIC_URL`, then `dev:twilio:configure`. Its dry run changed only
the dev TwiML App and the dev number, from an earlier dead tunnel to this one.

1. **A call-list customer calling back.** Jeel's phone is the one customer of the
   laptop's "Test call - Dec 20" list.
   - The card read "List · calling back" with the first name, the list, Amoxicillin
     and "0 · To call", and "Accepting opens Jeel's page".
   - Let ring out: missed. The inbound call was the customer's, with no lead, no
     text and no try.
   - Called again and accepted: their page opened. Calls read "Called us · nobody
     free" and "Called us · taken by Jeel · 7s", recorded with its transcript on
     the way. History read Called us, nobody free, Called us, taken by a rep (Jeel),
     Call ended · answered, Call recorded. Tries 0, result To call.
2. **A new caller.** Jeel had one phone, already a list customer on the laptop, and
   a list customer is never deleted. So the api ran for this one test on a fresh
   database, `e07_walk` (only a superadmin; dropped after), through a scratch
   compose file.
   - The card read "New caller". Accepted, the lead's page opened: Source "Called
     in", Questions "Called in", the timeline "Called in · Antibiotics" then
     "Incoming call · answered · 4s · Jeel".
   - Lead 1 was made: a `called_in` conversation in antibiotics, its arrival
     `called_in` and moved, the call answered in 4 seconds. The activity log had
     `call.incoming` with `newLead: true` and `ring: 'group'`, then
     `lead.picked_up`, `call.taken`, `call.ended` and `call.recorded`. No messages.
   - Edit saved a first and last name, the email left empty: `lead.details_saved`
     by Jeel, each from none.
3. **Not walked:** a missed new caller. It would text a real phone through the EZ
   Texting account production shares. `calls-live-check` and the e2e prove it.

Seen on the way: a lead with no name shows its number twice on its page - the
heading and the line under it - as it always has; once named, once.

After: the laptop's `.env` back as before the walk, the api on its own database, the
tunnel stopped, the test database dropped; the dev number points at the dead tunnel,
as `TWILIO-SETUP.md`, "Testing locally, on the dev number", says it may.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
