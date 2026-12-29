# Pay per call (Phase 10)

**Status:** In progress - E02-E06, E08 and E09 on `main` since 2026-12-23 (PR #39): someone we do not know who rings our number is made a lead and rings every agent who is free, the `called_in` conversation (migration 052), such a lead first in the queue when missed, the card's and the source's words, an agent typing a lead's name and email, a call-list customer calling back rung as theirs (053); walked on a real phone (E07); a rep calling a list customer from their page (E11, migration 054) and a call back nobody took on the queue's Missed calls card (E10, 055) on `main` since 2026-12-24 (PR #41), to walk on the dev number; deployed by 2026-12-24, seen on production; a call to us that ended before anyone took it saved as missed, and those saved answered put right (E12, migration 056) on `main` since 2026-12-24 (PR #43), to deploy; one call on production to record (`DEPLOY.md`, "Phase 10's deploy", "E12's deploy"; [the tracker](pay-per-call-tickets/README.md)).

The client wants to try pay-per-call leads: a vendor's ad sends callers to our
number. Nothing in a call says where the caller saw the number, so the app answers
every caller the same way, by who they are: a lead rings as it always has; someone
we do not know is made a lead as the call comes in - never texted the questions -
and every agent who is free rings at once, the first to accept taking the call and
the lead. Nobody answering, they hear the bucket's line and wait first in the queue
- never texted: they gave no permission to be (`PERMISSIONS.md`). The code: `backend/src/db/calls.ts`
(`startIncomingCall`), `backend/src/core/new-caller.ts`, the queue and Admin >
Leads' SQL, and on the screen `frontend/src/layout/IncomingCall.tsx` and
`frontend/src/pages/workspace/LeadHeader.tsx`.

## How it works

### Who is calling

One number, (480) 470-8259 - the one leads see on our calls. On every call Twilio
says who rang (`From`); the app looks them up:

```
someone rings (480) 470-8259
   │
   ├─ a lead ──────────────────► as before: their agent, or everyone free
   │                             (INCOMING-CALLS.md, "Who rings")
   ├─ a call-list customer ────► everyone free, as theirs: "List · calling back"
   ├─ a hidden number ─────────► Seri asks for a number (F24); she cannot - the goodbye
   └─ someone we do not know ──► made a lead, then everyone free (below)
```

- A **call-list customer** is not a lead and never becomes one (`CALL-LISTS.md`,
  rule 1). They rang back about our call, so they want to talk: everyone free rings,
  the card naming them and their list, and the first to accept takes the call and
  opens their page. Nobody free: the neutral line, no text. Never a try
  (`CALL-LISTS.md`, "A customer calling us back"). Missed, they show on the Queue
  page, in a Missed calls card, until someone gets back to them (E10); Call on their
  page calls them back (E11).
- A **hidden number** reaches us as Twilio's stand-in - `+266696687`, `anonymous`.
  Only a US or Canadian number is made a lead (`callerCanBeLead`). **Seri asks for
  one** (F24, `MISSED-CALLS.md`): when she can take a call for the first bucket, the
  call is written naming nobody (064 widened `calls_one_party` for it) and goes to
  her - "What's the best number to reach you?" - and she reads it back digit by
  digit. A US number they confirm names the call's caller (`nameHiddenCaller`,
  `db/calls.ts`, from `saveHeard`): a lead with that number; else a list customer's;
  else a lead made with it as a caller we do not know is - `called_in`, its arrival
  granting a call, never a text - with `call.caller_named`. What she hears after it
  fills their record, and her callback is theirs. Any other number stays in what
  she heard, and the call names nobody. She cannot take it: the goodbye, as
  before, and the activity log keeps the call.

### Someone we do not know

```
Twilio ── POST /incoming ──► not a lead, not in a list, a number we can call back
   │        one transaction: the lead (phone only), a called_in conversation in
   │        the first bucket, its arrival (source called_in), call.incoming
   ├─ someone free ──► everyone free rings, at most ten, 20 seconds: "New caller"
   │        ├─ one accepts ──► theirs: the call and the lead; the lead's page opens
   │        └─ nobody accepts, or the caller hangs up ──► missed
   └─ nobody free ──► Seri, when she can take it (F19): their name, an email,
            │          a time - the queue, "Wants a call · Tue 10 AM"
            └─ she cannot ──► missed at once

missed: the bucket's line ("... will call you back shortly") and the queue -
first, as a promised call; no text
```

- **The bucket** is the first - antibiotics, the only one there is. With several,
  one number cannot say which product the caller wants; the agent hears it.
- The recording notice comes first, as on every recorded call. A caller who hangs
  up during it is missed too: nothing rang, so nothing reports it, and the left-open
  sweep ends the call two or three minutes on (E12; `TWILIO.md`, "Calls whose end
  never came").
- Ringing everyone free, accepting and the claim are the ring of a lead nobody owns
  (`INCOMING-CALLS.md`, "A ring that goes to several people"); "free" is
  `AUTO-CALL-TRANSFER.md`, "Who is free". Free needs the "Taking calls" switch,
  which shows only with automated calls on - on in production. With them off, the
  call is missed at once, the lead still made and queued.
- Twilio asking again about the same call keeps the first decision: the lead and
  the call exist by then, and are not made twice. Two calls from one new number at
  once make one lead.
- A blocked number that rings is made a lead and rings, since they called us. Like
  every new caller, never texted.
- Wrong numbers and spam are made leads too: nothing tells them apart.

### The lead it makes

- **The lead:** the phone alone. The agent who holds it types the name and email on
  the lead's page ("Name and email", below).
- **Its conversation:** a status of its own, `called_in`, in the bucket's active
  flow, with no question. It is never texted: the opener, the retry, the resend, the
  expiry sweep and Seri's dialler all take only `open` conversations. A text from
  the caller needs a person (`STATE-MACHINE.md`, "Which replies need a person"). The
  conversation is what gives the lead its bucket, so the missed-call line and text
  are the bucket's, and what puts it in the queue.
- **Its arrival:** in that bucket, `source = 'called_in'`, started, with that
  conversation, and moved at once - it never came from an EZ Texting group, so the
  poller has nothing to move and a later arrival from the group is not taken for it.
  It gives the phone permission to be called, never to be texted (`PERMISSIONS.md`).
- **The queue:** in, with no score, until closed - they asked for us by calling. A
  missed call while the newest conversation is `called_in` ranks as a promised
  call, first, from the time of the missed call: the line promised a call back, and
  nobody's callback was booked (`QUEUE.md`, "The order").
- **Admin > Leads:** Ready until an agent touches it, then Working, as any lead
  (`ADMIN-LEADS.md`, "Status"); Source "Called in".
- **Later, from EZ Texting:** the same phone arriving in the bucket's group is an
  existing person - mid-flow while someone works them, otherwise started and texted
  the questions, as any returning lead (`BUCKETS.md`).

### On the screen

- **The card:** "New caller" while it rings, for a lead whose source is `called_in`
  and whom we have never called; the number in place of a name. The desktop
  notification names them by number.
- **The source:** "Called in" on the lead's page, the queue and Admin > Leads, where
  the raw value showed before; the filters keep the raw value.
- **The timeline:** the arrival, "Called in · Antibiotics", then the call.

### Name and email

The agent who holds a lead can type its first name, last name and email on the
lead's page. Each save writes the lead and a `lead.details_saved` record with what
each field was and became, in one transaction (`AUDIT.md`, "How to add an entry").
The poller never overwrites them: it saves a person once, by phone. It works on
every lead, not only those a call made.

**Seri fills the empty ones too** (F15): on a call to us nobody took, a name she
hears and an email they confirm fill a lead's empty fields, each recorded as
`lead.details_saved` by Seri - never a field that holds a value (`AI-AGENT.md`, "A
detail she keeps").

## Rules

1. **Only someone we do not know is made a lead by a call**: never a lead again,
   never a call-list customer, never a hidden number.
2. **A lead made by a call is never texted** - not the questions, not the
   missed-call text, not an agent's text: it has no permission to be
   (`PERMISSIONS.md`). A later arrival from EZ Texting gives it one.
3. **One transaction** makes the lead, its conversation, its arrival and the
   call's record: a call never leaves half a lead.
4. **The first to accept takes the call and the lead**, once.
5. **A missed new caller is first in the queue** until someone gets back to them - as
   every lead whose call nobody took is, since F16 (`QUEUE.md`, "The order").

## Data

It writes `leads` (phone; later name and email), `conversations` (status
`called_in`), `bucket_arrivals` (`source = 'called_in'`, `moved_at` set), `calls`
and `activity_log` (`call.incoming` with
`newLead`, or `call.missed` with it when nobody was free; `lead.details_saved`). It reads `list_customers` by
phone, and writes a call-list customer's call back as a `calls` row naming them
(053). Columns: `SCHEMA.md`.

## Code

| File | What it does |
|---|---|
| `backend/src/core/new-caller.ts` | `CALLED_IN_SOURCE`; `callerCanBeLead` (E04, E08) |
| `backend/src/db/calls.ts` | `startIncomingCall` makes the lead - `newCallerBucket` (E04, E08); a list customer's call back - `listCustomerCalling`, `startListCallBack`, and its claim in `takeIncomingCall` (E09) |
| `backend/src/integrations/twilio.ts` | `ringListCallBackTwiml`: the ring for a list customer calling back (E09) |
| `backend/src/db/list-calls.ts`, `backend/src/api/twilio-webhooks.ts` | `startCustomerCall`, and `/voice` with `listCustomerId`: a rep calls a list customer (E11) |
| `frontend/src/pages/ListCustomerPage.tsx`, `frontend/src/pages/workspace/CallControl.tsx`, `useLeadCall.ts`, `frontend/src/lib/calling.ts` | Call on a list customer's page, and the call bar (E11) |
| `backend/src/api/left-open.ts`, `backend/src/core/calls.ts` (`incomingEnd`), `backend/src/integrations/twilio-calls.ts` (`incomingRings`) | A call to us whose end never came ended by who took it - missed unless a person did (E12) |
| `backend/src/db/missed-list-calls.ts`, `backend/src/api/leads.ts`, `frontend/src/pages/QueuePage.tsx` (`MissedCalls`) | A call back nobody took, on the queue's Missed calls card until someone gets back to them (E10, `QUEUE.md`, "Missed calls") |
| `backend/src/db/queue.ts`, `backend/src/db/lead-state.ts` | `called_in` in the queue, a missed one first (E03) |
| `backend/src/core/lead-details.ts`, `backend/src/db/lead-detail.ts` | Name and email, checked and saved (E06) |
| `frontend/src/lib/caller-context.ts`, `frontend/src/layout/IncomingCall.tsx` | The card's line (E05) |
| `frontend/src/lib/source.ts` | The source in words (E05) |
| `frontend/src/pages/workspace/LeadHeader.tsx`, `frontend/src/pages/workspace/LeadDetailsForm.tsx` | The email, Edit and the form (E06) |

Migration 052's opening comment still speaks of "a pay-per-call number" and "that
number's bucket": it was written before E08, and a migration that has run is never
edited (`WORKFLOW.md`, "Migrations"). Its SQL - `called_in` added to the check - is
the same for one number.

## Tests

| What | Where |
|---|---|
| Someone we do not know made a lead, rung, taken, missed, queued - never texted; a hidden number and a call-list customer not | `backend/scripts/calls-live-check.ts`, `npm run e2e` (E04, E08) |
| A call-list customer calling back: rung as theirs, taken, missed, never a lead, a text or a try | `backend/scripts/calls-live-check.ts`, `backend/scripts/list-call-backs-upgrade-check.ts`, `npm run e2e` (E09) |
| A call to us that ended before anyone took it - the caller hung up during the notice - missed, a lead texted, a list customer on the card; those saved answered put right | `backend/scripts/calls-live-check.ts`, `backend/scripts/missed-calls-saved-answered-upgrade-check.ts`, `api/left-open.test.ts`, `core/calls.test.ts` (E12) |
| A call back nobody took on the Missed calls card, and each way off it; read on 055's index; the speed check | `backend/scripts/calls-live-check.ts`, `api/__tests__/queue.test.ts`, `QueuePage.test.tsx`, `npm run speed`, `npm run e2e` (E10) |
| A rep calls a list customer: placed, refused for each reason, never a try; Call on their page | `backend/scripts/calls-live-check.ts`, `backend/scripts/list-calls-by-reps-upgrade-check.ts`, `api/__tests__/calls.test.ts`, `ListCustomerPage.test.tsx`, `npm run e2e` (E11) |
| `called_in` in the queue and first when missed | `backend/scripts/queue-live-check.ts`, `npm run speed` (E03) |
| Name and email saved and recorded | `backend/scripts/lead-detail-live-check.ts` (E06) |

## Not done

- **Hold music when everyone is busy.** A caller nobody can take now is a missed
  call; the robot's hold line (`AUTO-CALL-TRANSFER.md`, "The hold line") could be
  reused.
- **Seri answering when a ring runs out** - Phase 11 (`MISSED-CALLS.md`); she
  answers a caller nobody is free for since F19.
- **Telling a pay-per-call caller from anyone else** - one number cannot; a number of
  its own could, and is not used.
- **A count on the dashboard** - calls in, answered, missed, how long. Admin > Leads'
  Source filter lists them. A missed list call back is on the Queue page only, not
  the dashboard or the top menu (E10).
- **Ringing with automated calls off**: the "Taking calls" switch is theirs.

## Decisions

| Decision | By | Date |
|---|---|---|
| A caller we hold no lead for can reach an agent: made a lead, every free agent rung, the first to accept taking the call and the lead - asked for by the client, to try pay-per-call leads | Jeel | 2026-12-22 |
| One number: the main one. No setting; anyone ringing it who is not a lead and not a call-list customer is made a lead, as a simple customer | Jeel | 2026-12-22 |
| A call-list customer calling back wants to talk: everyone free rings, the card naming their list; they stay a list customer (E09) | Jeel | 2026-12-22 |
| Never texted the questions: they are on the phone with us | Jeel | 2026-12-22 |
| Missed: the bucket's line and the queue as a missed call, first; the missed-call text dropped 2026-12-26 - they may not be texted (`PERMISSIONS.md`) | Jeel | 2026-12-22 |
| An agent can type a lead's name and email on its page, each change kept | Jeel | 2026-12-22 |
| A call-list customer's call back nobody took shows on the Queue page, in a Missed calls card for everyone, until someone gets back to them (E10) | Jeel | 2026-12-24 |
| A rep can call a list customer from their page - recorded, checked against the DNC list, never a try (E11) | Jeel | 2026-12-24 |

## History

- 2026-12-27 · A hidden number: Seri asks for one; a US number confirmed names the call's caller, a lead made if need be (064) · F24
- 2026-12-27 · A caller we do not know, nobody free: Seri takes their details, when she can · F19
- 2026-12-26 · Rule 5: every lead whose call nobody took is first, not only a new caller · F16
- 2026-12-26 · Name and email: Seri fills a lead's empty fields too, recorded by Seri · F15
- 2026-12-26 · A lead made by a call is never texted - not even the missed-call text or an agent's: rule 2 was "Only its missed-call text, or what an agent sends" (Jeel, 2026-12-22); the decision "Missed: the bucket's line and missed-call text, and the queue as a missed call, first" now without the text - the client's decision · F02
- 2026-12-26 · The arrival grants a call only · F01
- 2026-12-26 · Not done: Seri answering when nobody is free points to Phase 11 · Phase 11 planned
- 2026-12-24 · On `main` (PR #43): E12 in the Status line · release
- 2026-12-24 · E12: a call to us that ended before anyone took it is missed, not answered; 056 puts right those saved answered · seen on production, a list customer's call back saved answered and never on the card · E12
- 2026-12-24 · On `main` (PR #41): E10 and E11 in the Status line · release
- 2026-12-24 · E10 built: the Queue page's Missed calls card, migration 055 · E10
- 2026-12-24 · E11 built: Call on a list customer's page, migration 054; a number that is a lead's now refused, as `CALL-LISTS.md`'s rule 3 asks · E11
- 2026-12-24 · E10 and E11 planned: a call back nobody took on the queue, and a rep calling a list customer · Jeel: "if no one pick it should show on queue so agent know he missed call"
- 2026-12-23 · On `main` (PR #39): the Status line · release
- 2026-12-23 · Data: `call.missed` carries `newLead` only when nobody was free; Code: 052's comment predates E08 · docs check
- 2026-12-22 · E07: walked on the dev number - a call-list customer calling back, missed then taken; a new caller made a lead, taken and named; the deploy's runbook written · E07
- 2026-12-22 · E09 built: a call-list customer calling back rings everyone free as theirs, migration 053 · E09
- 2026-12-22 · One number (E08): the pay-per-call numbers and `TWILIO_PAY_PER_CALL_NUMBERS` removed - nothing in a call says where the caller saw the number, so on the main number pay-per-call callers and everyone else look the same; anyone we do not know is made a lead in the first bucket, but a call-list customer or a hidden number. The card's "New caller · Pay per call" now "New caller", the source "Pay per call" now "Called in" (`pay_per_call` was its value), the timeline's "Called in · pay per call" now "Called in". The decisions it replaced: "A Twilio number of its own for pay-per-call; a stranger on the main number hears the goodbye, as today" and "The card says 'New caller · Pay per call'" (Jeel, 2026-12-22) · Jeel · E08
- 2026-12-22 · E06 built: the agent holding a lead types its name and email, each change kept · E06
- 2026-12-22 · E05 built: "New caller · Pay per call" on the card; "Pay per call" as the source everywhere; the timeline's "Called in" · E05
- 2026-12-22 · E04 built: a stranger on a pay-per-call number made a lead in its bucket and rung; a hidden number left unknown · E04
- 2026-12-22 · E03 built: a `called_in` lead in the queue until closed, a missed one first · E03
- 2026-12-22 · E02 built: the `called_in` conversation, migration 052 · E02
- 2026-12-22 · E01 built: the numbers read, pointed and checked; `/incoming` names the bucket of a pay-per-call number dialled · E01
- 2026-12-22 · Written: the design and the tickets E01-E07 · the client asked for pay-per-call leads to reach an agent · Phase 10
