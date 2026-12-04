# First questions that never went out

When a lead's first question could not be sent, two things send it later: the
**retry**, by itself, within a day (`backend/src/worker/retry-openers.ts`, part of
the worker's cycle), and the **resend after an outage**, by hand, after a person
has looked at the list (`npm run openers:send-waiting`,
`backend/src/worker/send-waiting-openers.ts`). Both find the leads by one
definition (`backend/src/db/openers-never-sent.ts`) and send as the poller sends
its own (`sendOpener`, `backend/src/worker/opener.ts`; `POLLER.md`).

## How it works

### Retrying a failed opener

`worker/retry-openers.ts`, step 4 of the worker's cycle (`POLLER.md`, "The worker
cycle"). When EZ Texting refuses or is unreachable, the poller records the failure
and moves on; without a retry the lead would sit in the database, scored nothing, never contacted - the worst
failure in the system: a lead the client paid for, silent, with nothing on any
screen to say so.

**Which leads** - `db/openers-never-sent.ts`, one definition shared with the
resend below: a conversation still `open` with `expires_at IS NULL` never had a
first question go out, since `sendOpener` sets it only once one does - no
column needed. On top: still on its flow's first question, score 0, no message
from the lead, and no text of ours that went out or may have (a `sending` row
counts). **Only automated failures count as attempts** (`sent_by IS NULL`),
read from the failed message rows, so the count survives a restart. The text
after a missed call is an automated row too: it cannot reach a lead still
waiting on question 1 in normal use - a lead rings us back after an agent has
called - but if it did, a sent one would count as a text of ours that went out
and end the retries, and a refused one would count as an attempt. Oldest lead
first: they have been silent the longest.

**Only a bucket whose texts are on** (`buckets.texts_on`, B26): with them off,
its people are left alone - the poller does not read its group, and a first
question that never went out waits too, retried once they are on again if still
inside its day. The resend lists none of its people either.

**All of it is the open conversation's** (B14): the lead's replies, our texts and
the failed attempts since it began (`sinceConversationSql`, `db/lead-state.ts`).
`messages` carries no conversation, so "since it began" is how a row is told to be
its, compared on our own clock (`created_at`). A person back for a second bucket,
who answered the first and was texted in it, is retried as a new lead is. A reply
stored since the second began still stops it, whatever it answered: the reply flow
read it against the open conversation. A block is the number's, whichever
conversation it came in.

**Sent through `db/outbound.ts`** (`sendOpener`), which writes the row as
`sending` before the send and records EZ Texting's id after, so a text that went
out is never marked refused and retried because a database write after it
failed. The poller's own first question, the reply flow and the missed-call text
use the same helper.

**The backoff**, each wait counted from the *last failed attempt*:

| Attempt | When |
|---|---|
| 1 | The poller's own, as the lead arrives |
| 2 | 5 minutes after attempt 1 failed |
| 3 | 30 minutes after attempt 2 failed |
| 4 | 2 hours after attempt 3 failed |
| 5 | 6 hours after attempt 4 failed |

Then it stops and logs `opener.gave_up` once. If attempt 1 never happened at
all - no failed row - the first retry is a minute after the lead arrived. A
conversation more than **24 hours** old - from the person's arrival for it, the
arrival that started it (`conversationArrivedSql`), or when it began if it has
none - is never sent a first question by the retry (`tooOld` in its stats). Not
from "Received" (`QUEUE.md`, "When a lead was received"), as until B14: a later
arrival - held for another bucket - moves that, while the question waiting is
still this conversation's, as late as it was. The full schedule ends about nine
hours after the first failure, so the cap only catches a lead that was never
retried. EZ Texting being down is
usually minutes, and a first question an hour late is still worth sending - but
past the last attempt the failure is not passing, and an endless queue of doomed
sends would bury a real outage in noise. The lead keeps its failed rows, so an
agent opening it sees the red "!" and can text by hand.

**Three things it must never do**, all proved by
`scripts/retry-openers-live-check.ts`:

- **Text a blocked number.** A live `dnc_list` row keeps the lead out of the
  query, and `sendMessage` checks again anyway - a retry loop is exactly where a
  forgotten opt-out check would text someone who said STOP.
- **Send a second first question.** A lead whose first question went out has
  `expires_at` set and a non-failed outbound row, so it is never picked up.
  Texting a lead twice is worse than not retrying at all.
- **Send a first question days late** - except when a person decides to, after
  an outage: "Resending after an outage", below.

### Resending after an outage

`npm run openers:send-waiting` (`worker/send-waiting-openers.ts`, its arguments
in `core/resend-args.ts`) sends the first question, by hand, to leads an EZ
Texting outage left without one. The retry's "never a day late" is right for
something that runs by itself, on every lead, with nobody watching; asking those
leads anyway, days later, is a decision a person makes after looking at the
list. When and how to run it is in `DEPLOY.md`, "Resending after an outage".

**Which leads.** The retry's own definition (`db/openers-never-sent.ts`) - still
on the first question, nothing answered, no reply, no text of ours that went out
or may have, not blocked - and on top:

- **only leads the retry has given up on** - attempts used up, or past its day
  (`retryGaveUp`). A lead the retry may still send to is the retry's, so the two
  never text the same lead;
- **only leads that arrived in the window given** (`--from`, `--to`), by the
  person's arrival for the conversation - what the retry's day counts from, no
  copy of its own (B14);
- **only leads nobody has worked since the conversation began**: not picked up
  now, and no call, outcome, callback, note or text of an agent's since it began
  (`sinceConversationSql`). Days later, a lead a person has dealt with must not
  get an automated first question; what a person did in an earlier conversation,
  for another bucket, was about that one (B14).

A lead whose newest conversation expired before a first text went out - none of
ours since it began - is listed apart and never sent to: its conversation is over.

**How it sends.**

- **One text at a time, 30 seconds apart** by default (`--every`, never under
  10). A few hundred of the same text back to back is how a sender gets screened
  by the carriers.
- **Checked again just before each text**, so a lead who replies, is blocked or
  is picked up while it runs is skipped.
- **It stops at the first text EZ Texting refuses or does not answer** - one
  refusal after an outage most likely means more. Run again, it carries on: a
  lead already sent to no longer matches, so nothing is sent twice, and a text
  EZ Texting did not answer in time may have gone out and is never sent again.
- **One run at a time** - an advisory lock; a second run is refused.
- **Ctrl+C is safe.** A text in flight is recorded as possibly sent, and the
  lock goes with the connection.

It prints to the terminal and logs nothing of its own. Each text it sends is a
`messages` row, as for every automated text (`AUDIT.md`), sent the same way as
the retry's: rendered from the lead's flow, the reply window opened once it goes
out.

## Rules

1. **Never a blocked number.** A live `dnc_list` row keeps the lead out, and
   `sendMessage` checks again before the send.
2. **Never a second first question.** A lead whose first question went out, or may
   have - a `sending` row, a send that timed out - is never picked up.
3. **Never more than 24 hours late by itself.** Only a person, through the resend,
   sends one later, after looking at the list.
4. **The two never text the same lead**: the resend takes only leads the retry has
   given up on.
5. **All of it is the open conversation's** (B14): the replies, texts and attempts
   since it began, its day from the person's arrival for it.
6. **Never a bucket whose texts are off** (B26): its conversations wait, as its
   people do in its group.

## Data

Reads the open `conversations` whose first question never went out
(`expires_at` empty), their `messages` - the lead's replies, our texts, the
failed automated attempts (`sent_by IS NULL`) - `dnc_list`, and the arrival a
conversation's day counts from (`bucket_arrivals`); the resend also reads whether
an agent holds the lead, and an agent's calls, outcomes, callbacks, notes and
texts since the conversation began. Writes the first question's `messages` row
through `db/outbound.ts`, and the conversation's reply window once it goes out
(`worker/opener.ts`). Every table is in `SCHEMA.md`.

## Code

| File | What it does |
|---|---|
| `backend/src/worker/retry-openers.ts` | `retryFailedOpeners`, `retryGaveUp` - the backoff and the 24-hour cap |
| `backend/src/db/openers-never-sent.ts` | `findOpenersNeverSent` - which leads never got their first question |
| `backend/src/db/lead-state.ts` | `sinceConversationSql` - a lead's rows since a conversation began; `conversationArrivedSql` - when the person arrived for it (B14) |
| `backend/src/worker/send-waiting-openers.ts` | The resend after an outage |
| `backend/src/core/resend-args.ts` | Its arguments, pure |
| `backend/src/cli/send-waiting-openers.ts` | Its command |
| `backend/src/worker/opener.ts` | `sendOpener` - the first question, recorded, its reply window opened; shared with the poller (`POLLER.md`) |

## Tests

| What | Where |
|---|---|
| The backoff and the three must-nots; a person back for a second bucket - retried with its own first question, the first bucket's reply, sent text and five refused attempts not counted, an attempt at the instant it began counted; a reply since it began still stopping it; its day from its own arrival, not a later held one's; with no arrival, from when the conversation began (B14) | `backend/scripts/retry-openers-live-check.ts` |
| The resend: the leads it takes and those it must not, never twice across runs, the pace, stopping and carrying on, a lead that changes while it runs, one run at a time; a person back for a second bucket, worked in the first - listed and sent its first question, but not once worked since, nor when its own arrival is before the window though a held one is inside it; the second expired without one, listed apart (B14) | `backend/scripts/send-waiting-openers-live-check.ts` |
| The resend's arguments | `backend/src/core/resend-args.test.ts` |
| A bucket with its texts off (B26): its failed first question not a candidate, not retried, and its people not listed by the resend; switched on again, retried and listed | `backend/scripts/retry-openers-live-check.ts`, `backend/scripts/send-waiting-openers-live-check.ts`, "a person back for a second bucket" |

## Decisions

| Decision | By | Date |
|---|---|---|
| The opener retry counts each wait from the last failed attempt, and never sends a first question more than 24 hours after the lead arrived | Jeel | 2026-09-28 |
| A first question days late is sent only by hand, after a person has looked at the list - not by changing the retry | Jeel | 2026-10-16 |

## History

- 2026-12-03 · Never a conversation of a bucket with its texts off - the retry and the resend alike, in their one definition · B26
- 2026-12-03 · Written: split from `POLLER.md`, which had passed 600 lines (`DOCS.md`, rule 7) - the retry and the resend word for word, with their code, tests and decisions; the retry's place in the cycle corrected, the fourth task since B21. Their history stays in `POLLER.md`'s · docs split
