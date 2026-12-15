# C05 · List calls kept out of the leads' numbers

**Goal:** the queue, Admin > Leads, the lead card and timeline, Admin > Overview,
the Dashboard and Seri's health count only leads' calls; the robot's room, the hold
line and who is busy count list calls too.

**Why:** `CALL-LISTS.md`, rule 2: a list customer is never in the queue, Admin >
Leads or the Dashboard's lead and Seri numbers. The survey of 2026-12-14 found the
Dashboard counts every automated call as Seri's (`db/dashboard.ts`, its automated
`script_result` read), and `MISSED_YES_SQL` (`db/lead-state.ts`) puts a
`transfer_missed` at the top of the queue. And rule 5's room must include list
calls, or the robot would place more than `auto_call_calls_per_person` for each
person free.

**Depends on:** C02 · **Size:** S · **Status:** To do · **Deploy note:** none - with
no list call in the table every answer is as today.

## Build

Each reader of automated calls decided, the decision in a comment beside it:

- **Every automated call, list calls included** - as they are: `dialRoom`'s
  `underway` and `silent`, the hold check and `closeUnplacedCalls`
  (`db/auto-dial.ts`); `ON_HOLD_SQL` and `holdState` (`db/auto-calls.ts`);
  `ON_A_CALL_SQL` and `JUST_OFF_A_CALL_SQL` (`db/presence.ts`); `callsLeftOpen`
  (`db/calls.ts`); recordings and transcripts (`db/transcripts.ts`).
- **Leads' calls only** - `lead_id IS NOT NULL`, or a join to `leads` that already
  says it: `dialRoom`'s `refused` (`db/auto-dial.ts`) - a list call Twilio refuses
  pauses list calls only (`listRefused`, C11), since old numbers are refused more
  often than new leads' and must not pause Seri; `getDashboard`'s Seri and funnel
  reads (`db/dashboard.ts`), Admin > Overview (`db/admin-overview.ts`), Seri's
  fallback streak (`ai/health.ts`), `MISSED_YES_SQL` and the other queue reads
  (`db/lead-state.ts`), Admin > Leads' Call column (`db/leads.ts`), the lead
  timeline (`db/timeline.ts`), the texts after a call (`db/lead-texts.ts`),
  `worker/send-waiting-openers.ts`, callbacks (`db/callbacks.ts`).

## Done when

- [ ] `backend/scripts/dashboard-live-check.ts`: a list call answered, transferred
      and missed changes neither the team's numbers nor Seri's.
- [ ] `backend/scripts/queue-live-check.ts`: a list call ending `transfer_missed`
      puts nobody in the queue.
- [ ] `backend/scripts/admin-live-check.ts`: Overview unchanged by list calls.
- [ ] `backend/scripts/ai-agent-live-check.ts`: list calls are not in Seri's
      fallback streak.
- [ ] `backend/scripts/auto-dial-live-check.ts`: a list call under way takes a place
      in the room; a held list call stops the robot, as a held lead does.
- [ ] `backend/scripts/presence-live-check.ts`: a rep on a list call is not free.

## Tests

The live checks: every decision above is a read of the database.

## Docs to update in the same commit

`docs/DASHBOARD.md` (Seri's calls and the funnel: leads' calls only),
`docs/ADMIN.md` (Overview), `docs/AUTO-CALLS.md` ("Traffic": list calls take places
in the room and hold it), `docs/AUTO-CALL-TRANSFER.md` ("Who is free": a list call
makes its rep busy), `docs/QUEUE.md` (a list call never puts anyone in the queue),
`docs/CALL-LISTS.md`.

## Not in this ticket

Placing list calls after Seri's leads (C11).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
