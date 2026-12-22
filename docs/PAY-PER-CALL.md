# Pay per call (Phase 10)

**Status:** In progress - E01, the numbers read, pointed, checked and named on the call's record, E02, the `called_in` conversation (migration 052), E03, such a lead in the queue and first when missed, E04, a stranger on a pay-per-call number made a lead and rung, E05, the card's and the source's words, and E06, name and email on the lead's page, on `dev`; E07, the walk on the dev number and the deploy, to do ([the tracker](pay-per-call-tickets/README.md)).

A **pay-per-call number** is a Twilio number of our own that a pay-per-call vendor
sends callers to, tied to one bucket. A caller we hold no lead for who dials it is
made a lead in that bucket as the call comes in - never texted the questions - and
every agent who is free rings at once; the first to accept takes the call and the
lead, and the lead's page opens. Nobody answering, they hear the bucket's line, get
its missed-call text, and wait first in the queue. A stranger on the main number
hears the neutral goodbye, as today (`INCOMING-CALLS.md`, "Who rings"). The code it
changes: `backend/src/twilio-settings.ts`, `backend/src/api/twilio-webhooks.ts`
(`/incoming`), `backend/src/db/calls.ts` (`startIncomingCall`), the queue and
Admin > Leads' SQL, and on the screen `frontend/src/layout/IncomingCall.tsx` and
`frontend/src/pages/workspace/LeadHeader.tsx`.

## How it works

### The numbers

`TWILIO_PAY_PER_CALL_NUMBERS`, in the server's `.env` only: pairs of a bucket's key
and a number, comma-separated - `antibiotics:+14805550100`. The numbers are the
Twilio account's, so they are never in the repo, as `TWILIO_PHONE_NUMBER` is not.
Empty, there is no pay-per-call: every caller we hold no lead for hears the neutral
goodbye, exactly as before Phase 10.

- `twilio:configure` points each number's Voice URL at
  `/api/webhooks/twilio/incoming`, as it points the main number, with the same
  refusals and `--dry-run` (`TWILIO-SETUP.md`, "Pointing Twilio at the server").
- The health check checks each number the way it checks the main one: on the
  account, and pointed here.
- `/incoming` reads Twilio's `To` - the number dialled - and matches it against the
  pairs. A pair whose bucket does not exist is no pay-per-call number, and is logged.
- One number belongs to one bucket; a bucket may have several numbers.
- A pay-per-call number may be the main number itself: then every stranger on it is
  made a lead. That is how a laptop tests it on the dev number, (480) 530-8582, its
  only number.

### A call on a pay-per-call number

```
a stranger dials antibiotics' pay-per-call number
   │
   ▼
Twilio ── POST /incoming ──► To is a pay-per-call number; From is no lead
   │        one transaction: the lead (phone only), a called_in conversation in
   │        the bucket, its arrival (source pay_per_call), call.incoming
   ├─ someone free ──► everyone free rings, at most ten, 20 seconds:
   │        │           "New caller · Pay per call"
   │        ├─ one accepts ──► theirs: the call and the lead; the lead's page opens
   │        └─ nobody accepts, or the caller hangs up ──► missed
   └─ nobody free ──► missed at once

missed: the bucket's line ("... will call you back shortly"), its missed-call
text, and the queue - first, as a promised call
```

- The recording notice comes first, as on every recorded call.
- Ringing everyone free, accepting and the claim are the ring of a lead nobody owns
  (`INCOMING-CALLS.md`, "A ring that goes to several people"); "free" is
  `AUTO-CALL-TRANSFER.md`, "Who is free". Free needs the "Taking calls" switch,
  which shows only with automated calls on - on in production. With them off, the
  call is missed at once, the lead still made, texted and queued.
- A caller we already hold a lead for rings as today, whichever number they dial
  (`INCOMING-CALLS.md`, "Who rings"); the `call.incoming` record names the
  pay-per-call bucket.
- Twilio asking again about the same call keeps the first decision: the lead and
  the call exist by then, and are not made twice.
- A blocked number that dials it is made a lead and rings, since they called us,
  but is never texted (`INCOMING-CALLS.md`, "A missed call").
- A caller who hides their number - Twilio's stand-in, `+266696687` or `anonymous`
  - is not made a lead: nobody could call them back. Only a US or Canadian number
  is; anyone else hears the neutral goodbye, recorded with the bucket.

### The lead it makes

- **The lead:** the phone alone. The agent who holds it types the name and email on
  the lead's page ("Name and email", below).
- **Its conversation:** a new status, `called_in`, in the number's bucket's active
  flow, with no question. It is never texted: the opener, the retry, the resend, the
  expiry sweep and Seri's dialler all take only `open` conversations. A text from
  the caller needs a person (`STATE-MACHINE.md`, "Which replies need a person"). The
  conversation is what gives the lead its bucket, so the missed-call line and text
  are the bucket's, and what puts it in the queue.
- **Its arrival:** in that bucket, `source = 'pay_per_call'`, started, with that
  conversation, and moved at once - it never came from an EZ Texting group, so the
  poller has nothing to move and a later arrival from the group is not taken for it.
- **The queue:** in, with no score, until closed - a caller asked for us by
  dialling. A missed call while the newest conversation is `called_in` ranks as a
  promised call, first, from the time of the missed call: the line promised a call
  back, and nobody's callback was booked (`QUEUE.md`, "The order").
- **Admin > Leads:** Ready until an agent touches it, then Working, as any lead
  (`ADMIN-LEADS.md`, "Status"); Source "Pay per call".
- **Later, from EZ Texting:** the same phone arriving in the bucket's group is an
  existing person - held or mid-flow while someone works them, otherwise started
  and texted the questions, as any returning lead (`BUCKETS.md`).

### On the screen

- **The card:** "New caller · Pay per call" while it rings, for a lead whose source
  is pay-per-call and whom we have never called; the number in place of a name. The
  desktop notification names them by number.
- **The source:** "Pay per call" on the lead's page, the queue and Admin > Leads,
  where the raw value showed before.
- **The timeline:** the arrival, "Called in · pay per call · Antibiotics", then the call.

### Name and email

The agent who holds a lead can type its first name, last name and email on the
lead's page. Each save writes the lead and a `lead.details_saved` record with what
each field was and became, in one transaction (`AUDIT.md`, "How to add an entry").
The poller never overwrites them: it saves a person once, by phone. It works on
every lead, not only pay-per-call ones.

## Rules

1. **Only a pay-per-call number makes a lead from a call.** A stranger on the main
   number is never made a lead.
2. **A lead made by a call is never texted the questions.** Only its missed-call
   text, or what an agent sends.
3. **One transaction** makes the lead, its conversation, its arrival and the
   call's record: a call never leaves half a lead.
4. **The first to accept takes the call and the lead**, once.
5. **A missed pay-per-call caller is first in the queue** until someone gets back to
   them.
6. **No pay-per-call number in the repo**, nor in any log line.

## Data

It writes `leads` (phone; later name and email), `conversations` (status
`called_in`), `bucket_arrivals` (`source = 'pay_per_call'`, `moved_at` set),
`calls`, `messages` (the missed-call text) and `activity_log` (`call.incoming`,
`lead.details_saved`). Columns: `SCHEMA.md`.

## Code

| File | What it does |
|---|---|
| `backend/src/twilio-settings.ts` | Reads `TWILIO_PAY_PER_CALL_NUMBERS` (E01) |
| `backend/src/api/twilio-webhooks.ts` | `/incoming` matches `To` (E01) |
| `backend/src/db/calls.ts` | `startIncomingCall` makes the lead (E04) |
| `backend/src/db/queue.ts`, `backend/src/db/lead-state.ts` | `called_in` in the queue, a missed one first (E03) |
| `backend/src/cli/twilio-configure.ts`, `backend/src/integrations/twilio-health.ts` | Points and checks each number (E01) |
| `frontend/src/lib/caller-context.ts`, `frontend/src/layout/IncomingCall.tsx` | The card's line (E05) |
| `frontend/src/pages/workspace/LeadHeader.tsx` | The source's words; name and email (E05, E06) |

## Tests

| What | Where |
|---|---|
| A stranger on a pay-per-call number made a lead, rung, taken, missed, texted, queued | `backend/scripts/calls-live-check.ts`, `npm run e2e` (E04) |
| `called_in` in the queue and first when missed | `backend/scripts/calls-live-check.ts`, `npm run speed` (E03) |
| The numbers read, matched, pointed and checked | the unit tests of E01 |

## Not done

- **Hold music when everyone is busy.** A caller nobody can take now is a missed
  call; the robot's hold line (`AUTO-CALL-TRANSFER.md`, "The hold line") could be
  reused.
- **Seri answering when no agent is free.**
- **A count on the dashboard** - calls in, answered, missed, how long. Admin > Leads'
  Source filter lists them.
- **Ringing with automated calls off**: the "Taking calls" switch is theirs.

## Decisions

| Decision | By | Date |
|---|---|---|
| A caller we hold no lead for can reach an agent: made a lead, every free agent rung, the first to accept taking the call and the lead - asked for by the client, to try pay-per-call leads | Jeel | 2026-12-22 |
| A Twilio number of its own for pay-per-call; a stranger on the main number hears the goodbye, as today | Jeel | 2026-12-22 |
| Never texted the questions: they are on the phone with us | Jeel | 2026-12-22 |
| Missed: the bucket's line and missed-call text, and the queue as a missed call, first | Jeel | 2026-12-22 |
| The card says "New caller · Pay per call" | Jeel | 2026-12-22 |
| An agent can type a lead's name and email on its page, each change kept | Jeel | 2026-12-22 |

## History

- 2026-12-22 · E06 built: the agent holding a lead types its name and email, each change kept · E06
- 2026-12-22 · E05 built: "New caller · Pay per call" on the card; "Pay per call" as the source everywhere; the timeline's "Called in" · E05
- 2026-12-22 · E04 built: a stranger on a pay-per-call number made a lead in its bucket and rung; a hidden number left unknown · E04
- 2026-12-22 · E03 built: a `called_in` lead in the queue until closed, a missed one first · E03
- 2026-12-22 · E02 built: the `called_in` conversation, migration 052 · E02
- 2026-12-22 · E01 built: the numbers read, pointed and checked; `/incoming` names the bucket of a pay-per-call number dialled · E01
- 2026-12-22 · Written: the design and the tickets E01-E07 · the client asked for pay-per-call leads to reach an agent · Phase 10
