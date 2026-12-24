# E12 · A call to us that ended before anyone took it, saved as missed

**Goal:** A call to us that nobody took is `missed` however it ended - the caller
hanging up during the recording notice included - so a list customer's shows on
the queue's Missed calls card, a new caller's is first in the queue, and a lead's
gets its missed-call text and callback. The ones already saved `answered` are put
right.

**Why:** Found on production, 2026-12-23: a list customer's call back rang one rep
(`call.incoming`, `ring: 'group'`, `rung: 1`), nobody took it, and 16 minutes later
it was saved `answered` - no agent, 4 seconds, no recording - so it never showed on
the Missed calls card (E10) beside the three saved `missed`. The caller hung up
during the recording notice, which plays before the ring: nothing had rung, so
neither `/status` nor `/incoming/after` - each a ring's report - ever came. The
left-open sweep then asked Twilio, whose record of the caller's side read
`completed` - our server picked up to play the notice - and saved it `answered`.
`TWILIO.md`'s "Not done" named the gap: "such a call may be saved `answered`
whoever picked up. Not seen on a real call."

**Depends on:** E09, E10 · **Size:** S · **Status:** Done 2026-12-24 - proved under As built · **Deploy note:**
migration 056, by the usual runbook.

## Build

- `backend/src/core/calls.ts`: `incomingEnd(rings, takenBy)` - answered only when
  the person on the call (`calls.agent_id`: the one it rang, or the first to
  accept) had their ring answered, the talk time that ring's; otherwise missed.
  `INCOMING_LEFT_OPEN_MINUTES`, 2.
- `backend/src/integrations/twilio-calls.ts`: `incomingRings` - the call's child
  calls, each ring with whom it rang, how it ended and its length; shared with
  `transferRings`.
- `backend/src/api/left-open.ts` `closeFromTwilio`: a call to us is ended by
  `incomingEnd`, not by Twilio's status of the caller's side; a lead's missed one
  texted, as `/incoming/after` texts it. `closeLeftOpen` passes who took it.
  Looked at every minute.
- `backend/src/db/calls.ts` `callsLeftOpen`: a call to us after 2 minutes, any
  other after 15; with its direction and agent.
- Migration 056: every inbound call saved `answered` with no agent becomes
  `missed`, no talk time, each with `call.outcome_corrected` keeping what it was.

## Done when

- [x] `core/calls.test.ts`: nothing rang, missed; rang everyone, nobody took it;
      taken, the taken ring's length; a refused accept is not the taken ring; the
      one agent never answered.
- [x] `api/left-open.test.ts`: the caller hung up during the notice - missed though
      Twilio says completed; a lead's texted, a list customer's not; taken,
      answered; rings unreadable or the call going, left alone.
- [x] `integrations/twilio-calls.test.ts`: the rings read, none, Twilio down.
- [x] `backend/scripts/calls-live-check.ts`, the real sweep with Twilio stood in:
      a list customer's call back on the card; a new caller texted and tagged; a
      lead's own agent rung - missed, the callback booked, texted; taken -
      answered; a call to us asked about after 2 minutes, any other after 15. Seen
      to fail on the sweep before.
- [x] An upgrade check: 056 over 055's database - the two wrong ones corrected and
      recorded, every other call as it was.

## Tests

Unit tests for the rule and the sweep; the live check against a real Postgres; the
upgrade check.

## Docs to update in the same commit

- `docs/TWILIO.md` ("Calls whose end never came", "Not done"),
  `docs/INCOMING-CALLS.md` ("A missed call"), `docs/QUEUE.md` ("Missed calls"),
  `docs/CALL-LISTS.md` ("A customer calling us back").
- `docs/AUDIT.md` (`call.outcome_corrected`), `docs/LOGGING.md`, `docs/SCHEMA.md`
  (056), `docs/TESTING.md`.
- `docs/PAY-PER-CALL.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md` and this tracker.

## Not in this ticket

A lead's call that rang one agent and was saved `answered` before this: it names
that agent from the start, so the data cannot tell it from one the agent took; it
is left as it is. An agent's own call closed late is still ended from its first
leg, the browser's (`TWILIO.md`, "Not done"). A status callback on the number
itself, which would report the caller hanging up at once: it needs
`twilio:configure` on production.

## As built

2026-12-24. As the ticket, with these additions:

- **Why nothing reported the end.** The recording notice plays before `<Dial>`
  (`ringAgentTwiml`, `ringEveryoneTwiml`, `ringListCallBackTwiml`). A caller who
  hangs up while it rings is reported - `/incoming/after` is asked then (seen
  2026-10-17) - but one who hangs up during the notice never reaches the ring, so no
  report comes. The same for a lead's ring to their agent and a new caller's ring to
  everyone, not only a list customer's: each was saved `answered` 15 minutes on.
- **The missed-call text is sent now**, two or three minutes late. `TWILIO.md` had
  "No text goes with a missed call found this way - it is minutes late" when the
  sweep found it 15 to 20 minutes on; the caller who hung up during the notice heard
  no line, and the text is the promise.
- **`transferRings` and `incomingRings` share one reader** (`ringsOf`), each ring
  with its length now.
- **Who took it is matched by browser name**, `client:<identity>` - a second accept
  that was refused has a `completed` ring too, but it is not the taken one.
- **056 corrects only calls with no agent.** A lead's ring to their own agent names
  them from the start; one of those saved `answered` wrongly cannot be told from the
  data, so it is left.

Proved by:
- `core/calls.test.ts` at 33, `api/left-open.test.ts` at 13,
  `integrations/twilio-calls.test.ts` at 25;
- `calls-live-check` at 256 - the real sweep with Twilio stood in: a list customer's
  call back hung up during the notice - missed, on the card, no text; a new caller -
  missed, texted, tagged Missed call; a lead's own agent rung - missed, the callback
  booked, texted; taken - answered, 50 seconds, off the card; a call to us asked
  about after 2 minutes, an agent's own after 15. On the sweep before, six of them
  fail, the first "missed, not answered, though Twilio said completed";
- `missed-calls-saved-answered-upgrade-check` (6);
- the backend at 2,616, lint, types; every live check; the e2e; the images built.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
