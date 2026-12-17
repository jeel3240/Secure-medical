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

**Depends on:** C02 · **Size:** S · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** none - with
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

- [x] `backend/scripts/dashboard-live-check.ts`: a list call answered, transferred
      and missed changes neither the team's numbers nor Seri's.
- [x] `backend/scripts/queue-live-check.ts`: a list call ending `transfer_missed`
      puts nobody in the queue.
- [x] `backend/scripts/admin-live-check.ts`: Overview unchanged by list calls.
- [x] `backend/scripts/ai-agent-live-check.ts`: list calls are not in Seri's
      fallback streak.
- [x] `backend/scripts/auto-dial-live-check.ts`: a list call under way takes a place
      in the room; a held list call stops the robot, as a held lead does.
- [x] `backend/scripts/presence-live-check.ts`: a rep on a list call is not free.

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

2026-12-15. Three reads changed; every other reader already counted as decided -
a join with `leads` or the conversation, or keyed by the lead - and carries a
comment saying so:

- **`dialRoom`'s `refused`** reads leads' calls only (`c.lead_id IS NOT NULL`);
  under way, silent and on hold count every automated call. The comment says why,
  and that `listRefused` is C11's.
- **The Dashboard's Seri numbers** read leads' calls only. Its team and per-person
  numbers needed no change: Calls made is browser calls, and Talked to counts
  distinct leads, so a rep's talk with a list customer - no lead - is not one; a
  comment at `TALKED` says so.
- **Admin > Overview's Last active** leaves out a list customer's call. Its other
  numbers read leads, outcomes and texts.
- **Comments only** at `fallbackStreak`, `MISSED_YES_CALL`, Admin > Leads'
  `CALL_COLUMN_CALLS`, the timeline, `sendCallLinkText`, the opener resend,
  callbacks' missed calls, `ON_A_CALL_SQL`, `JUST_OFF_A_CALL_SQL`, `onHoldSql`,
  `callsLeftOpen` and `saveRecording`.

**Proved:** `dashboard-live-check` 46 (every period, both viewers, before and after
five list calls of every ending), `queue-live-check` 147, `admin-live-check` 113
(Overview without its moving `since`), `ai-agent-live-check` 169 (a list call
Seri took refused - `calls_list_call_not_seri`; one between fallbacks neither adds
to the streak nor breaks it), `auto-dial-live-check` 123 (the room, the hold, a
list call refused not pausing Seri, a lead's still pausing it),
`presence-live-check` 68. On the code before the change the Dashboard's, Admin's
and the refusal's checks fail; the queue's, Seri's and presence's pass both ways -
the joins already left list calls out - and guard that from here. Every live and
upgrade check passes. The end-to-end script, 219; the speed check at 50,000 leads -
the Dashboard today 111 ms, Overview 30 days 33 ms, the robot's look 1 ms.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
