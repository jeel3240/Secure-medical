# Poller

Takes people in from EZ Texting: each bucket's main group read whole, everyone in
it taken in - a new person's lead saved, their first question sent - then moved to
the bucket's in-app group, "<main group> - In app" (B24, the two-group read;
`BUCKETS.md`, "Finding people: two groups per bucket"). It runs in the worker
process, one cycle at a time, waiting `poll_interval_seconds` (30) after each
cycle ends before the next. The code is `backend/src/worker/poller.ts` and the
loop `backend/src/worker/index.ts`; sending question 1 is
`backend/src/worker/opener.ts`, shared with the opener retry. The EZ Texting
behaviour it depends on is in `EZTEXTING-API.md`.

**Not on production yet:** it reaches production in Phase 8's one deploy (B46),
the switch-over first - the antibiotics group holds every lead the app has ever
taken in, and older contacts it never took in, so its first read moves them
without a text ("The switch-over", B25).

## How it works

### The worker cycle

One cycle does up to six things, in this order, each in its own try/catch so
that a failure in one never stops the others:

1. **A look at the buckets' EZ Texting groups** (`checkBucketGroups`,
   `db/bucket-groups.ts`, B21; `BUCKETS.md`, "Finding people"). One `listGroups`
   - none when no bucket holds a group and none is to be filled: antibiotics' main
   group filled from `EZT_GROUP` while it is empty - the group of exactly that
   name, once; optional since B25, set only on production's server for its first
   cycle after Phase 8's deploy, retired in B55 - and every group a bucket holds
   matched by id, a rename followed,
   a gone group marked missing, which health shows. Each change is in the
   activity log (`AUDIT.md`). The poll then reads the groups as they are now, and
   leaves out a bucket whose group is gone.
2. **This poll** - "A cycle", below.
3. **The expiry sweep** (`worker/expiry.ts`). Expiring is local work that must
   keep happening while EZ Texting is unreachable; its rules are
   `STATE-MACHINE.md`, "Expiry".
4. **The retry of first questions that never went out**
   (`worker/retry-openers.ts`) - "Retrying a failed opener", below.
5. **Fetching call transcripts** (`worker/transcripts.ts`, `TWILIO.md`,
   "Recordings and transcripts").
6. **The robot's calls** (`worker/auto-calls.ts`), only with automated calls on
   (`AUTO_CALLS`) and calling set up - `AUTO-CALLS.md`, "When a lead is called".
   It runs last, so a slow poll delays it in the same cycle. With Seri, the AI
   agent, switched on, it first asks whether she can take calls - OpenAI
   answering, checked at most once a minute, and her last calls not all falling
   back (`AI-AGENT.md` section 6).

Then the worker reads `poll_interval_seconds` again - each time, so a change
takes effect without a restart - and waits that long. **Every call to EZ
Texting gives up after 30 seconds**, so one hung connection cannot stall the
cycle. **One cycle runs at a time, however many workers run**: each holds a
Postgres advisory lock (`withTryLock`, `db/locks.ts` - the dialler's own lock is
built on it). A second worker on the same database, started by mistake, skips
its cycle and says so once (`worker.another_running`) rather than polling and
retrying beside the first. The lock is the session's, so a worker that dies lets
it go with its connection.

What the poller owns of expiry is setting `expires_at` and `question_sent_at`
when the first question goes out (`worker/opener.ts`); the second is what lets
the lead's first reply count as an answer (`STATE-MACHINE.md`, rule 2c).

### Why polling, and why by group

EZ Texting does not tell us when a contact appears, so we ask - by membership,
never by date. A contact already on the account keeps its `createdAt` when it joins
another group, and has no `updatedAt` (`EZTEXTING-API.md`, "One contact per phone
number"), so a date could never show a person added back, or added to a second
bucket. Each bucket has two groups instead: the partner adds people to its main
group, and the poller moves each person it takes in to its in-app group. So
whoever is in a main group has not been taken in there yet, however long ago they
were added - and someone added back is in it again.

Nothing is missed for showing late: EZ Texting lists a new contact some time after
creating it, and a contact stays in the main group until the poller moves it, so
it is taken in by whichever cycle first sees it. Before B24 the poller read by
`createdAt` back to a checkpoint, and a contact listed more than 5 minutes late was
never taken in (review R12).

### A cycle

For each bucket whose main group is set and on the account (B21's columns, kept by
the cycle's look) - in bucket id order (`pollOnce`, `pollBucket`) - but a bucket
whose switch-over is to run, which has that in place of this read ("The
switch-over"):

1. **Read the main group whole** (`readGroup`): every page, 200 a page, by the
   group's name and `EZT_SOURCE` (`listContacts`) - all of it before anyone is
   moved, as moving people out while paging would shift the pages under the read.
   A stop at 50 pages, 10,000 contacts: what was read is taken in, the rest wait in
   the group for a later cycle, and the read is not whole.
2. **Keep each contact really in the group** - by the group's **id** against its
   `groups[]` (`groupWithId`), since the name filter is a `like` - and each phone
   once. The rest are counted `skipped`.
3. **Settle**, after a whole read: every unmoved arrival in the bucket of a person
   not in the group is marked moved (`settleArrivals`, `db/arrivals.ts`) - "Why
   each piece is there".
4. **The in-app group**, found on the account by its name or created, once, before
   the first move (`ensureInAppGroup`, `db/bucket-groups.ts`, B21) - not asked for
   while the group is empty. One that cannot be had - a main group renamed past 16
   characters, say - stops that bucket's read (`poll.bucket_failed`).
5. **Each person, on their own** (`takeInAndMove`) - one that fails is logged,
   counted in `failed`, and passed:
   - taken into the bucket, in one transaction (`takeIn`, `db/take-in.ts`, B23):
     1. the lead, by phone, locked - or saved, a new person;
     2. **only moved** when they already have an arrival in this bucket not yet
        moved - a move that failed before: never a second arrival, never a second
        text;
     3. what happens is `decideArrival`'s (`core/arrivals.ts`, B22; `BUCKETS.md`,
        "Active in one bucket at a time"), from every fact in one query
        (`arrivalFacts`): **blocked** - on the DNC list, opted out, or suppressed
        before - a new person saved with a `suppressed` conversation, and the
        number blocked when EZ Texting has it opted out and we hold no live block
        ("Who is never texted"); **started** - a conversation on the first question
        of the bucket's active flow (`startConversation`, `db/flows.ts`), their
        open conversation expired first when past its deadline; or **held**, a
        **wrong number** or **mid-flow** - the arrival only;
     4. the arrival (`recordArrival`, `db/arrivals.ts`) - the record of taking
        them in: the bucket, the contact's `createdAt` and `source`, what it did,
        and the conversation it started - in the same transaction, so neither is
        ever saved without the other (rule 9);
   - once committed, a started conversation's first question is sent and recorded
     as an outbound message (`openLead`);
   - **moved** from the main group to the in-app group - added there, then removed
     from the main group (`moveContact`; `EZTEXTING-API.md`, "Moving a contact"),
     two of the account's 200 requests a minute - and the arrival marked moved
     (`markArrivalMoved`). Everyone taken in is moved, blocked and held people too:
     the main group holds only people not yet taken in.
6. Write `ezt_last_read_at` (`markEztRead`, `db/poll-state.ts`) when a bucket's
   group was read - wholly, or cut short with contacts listed - or there was no
   bucket to read: the worker is alive either way, and health's `groups` check says
   why nobody is read. Not when every read failed. It is what the health check and
   Admin > Leads' "Synced" call the last poll (`LAST_READ_AT_SQL`).

### The switch-over

Once, before a bucket's first two-group read, while its `switched_over_at` is
empty (B25, migration 042): antibiotics', on a database the date-based read ran
on - one holding a lead or the old checkpoint. Every other bucket is filled in by
042 or the column's default, and so is antibiotics on a database with no past: a
new bucket's group, or a new server's, holds only people never taken in.

The date-based read found people by `createdAt` and took nobody out of the group,
so antibiotics' group holds everyone it took in and older contacts it never did.
Each cycle, in place of the bucket's read (`switchOverBucket`, `worker/poller.ts`):

1. **Read a page at a time**, newest first, until more people from before are found
   than one cycle moves - 25, `SWITCH_OVER_BATCH` - or the group ends. Each kept by
   the group's id, and once, as on any read.
2. **A contact created after the old checkpoint** - `ezt_poll_checkpoint` as the
   date-based read last wrote it (`fromBefore`, `core/switch-over.ts`) - is one it
   had not read: taken in, texted when owed and moved, as on any read
   (`takeInAndMove`), so nobody arriving at the switch-over is lost. One it had
   taken in all the same, the checkpoint held back behind a contact that failed,
   still has its backfilled arrival unmoved, so is only moved.
3. **Everyone else is from before**: up to 25 moved to the in-app group - made here
   the first time (`ensureInAppGroup`) - **without a text**, never taken in; the
   arrival of each the app holds marked moved (`markMovedFromBefore`,
   `db/switch-over.ts`). The cycle is recorded, `bucket.switch_over_moved`
   (`AUDIT.md`), a 429 or not.
4. **Finished** when the read reached the group's end and everyone from before it
   found was moved (`finishSwitchOver`), in one transaction: every other unmoved
   arrival in the bucket settled - but those of people just taken in whose move
   failed, which the next read retries; `switched_over_at` filled; and
   `bucket.switched_over` recorded with the cycles' totals and the old checkpoint's
   value - its only record once the row goes (B55). From the next cycle, the
   bucket's ordinary read.

**25 a cycle** is 50 of the account's 200 requests a minute every 30 seconds - 100
a minute with a page read, half the account's, so production's texts and reads go
on beside it (`EZTEXTING-API.md`, "Rate limit"); 5,000 people from before take 200
cycles, under two hours. A 429 stops the poll as on any read, and the next cycle
goes on. **With no checkpoint**, or one that is not a time, everyone is from
before: the switch-over takes nobody in.

`ezt_poll_checkpoint` is read by nothing else since B24, and `poll_overlap_minutes`
by nothing; B55 deletes both rows, in a deploy after the switch-over is seen done.

### Why each piece is there

**The whole group read before anyone is moved.** Paging and moving at once would
shift the pages: moving page 0's people out makes page 1's the new page 0, and the
read skips them. Reading first, then working, sees everyone listed; anyone missed
by a page shifting under a partner's add is simply read next cycle, still in the
group.

**The group re-check, by id.** The `groupName` filter is a `like` match, whatever
the case, and a group's name can change - its id never - so membership is checked
against `groups[]` by the main group's id rather than trusted from the filter.

**The lead, locked by phone.** The API has no per-contact id, so phone is the
only stable identity: a phone is one lead, found and locked (`FOR UPDATE`), or
saved (`ON CONFLICT (phone) DO NOTHING`, then found). Two takes of one phone at
once wait for each other: the second finds the first's unmoved arrival and only
moves them - never a second lead, conversation or arrival. Without the lock, two
takes of someone we hold raced into the one-arrival index and one failed (B23,
seen in the live check).

**The text before the move, the mark after it.** A person is saved and texted
before they are moved, and their arrival marked moved only once they are. A move
that fails leaves them in the main group with their arrival unmoved, so the next
read finds them, sees it, and retries the move alone
(`bucket_arrivals_one_unmoved`). Marking first would have the next read take them
in again - a second arrival for every retried move, and every 429 in a backlog is
one.

**Settling.** An unmoved arrival is what tells the next read "only move them". One
left behind by a person no longer in the group - moved by a move whose mark then
failed, or taken out of the group by hand - would make a later return look like a
move to retry: moved, never taken in, never texted. So after every whole read,
every unmoved arrival in the bucket of a person it did not list is marked moved.
Only after a whole read: one cut short could miss someone still waiting, who would
be settled, then taken in again as mid-flow when read next.

**One bucket never stops the rest; a 429 stops the poll.** A read that fails, or an
in-app group that cannot be had, is logged (`poll.bucket_failed`) and the next
bucket read; its people wait in its group. A 429 (`EztRateLimitError`) means the
account's requests for the minute are spent - for every bucket, and for production
too, on a shared account - so the poll stops there: whoever was not reached is
read next cycle, still in the group; a person taken in whose move was refused has
the move retried alone (`poll.rate_limited`).

**In bucket id order.** When one person arrives in two buckets in one read, the
lower id takes them in and the other holds them: the first `takeIn` has started a
conversation by the time the second looks (`BUCKETS.md`, decision 6).

**One person never stops the rest.** Each is taken in and moved inside their own
`try`. One the database refuses - their lead, their facts, their conversation,
their arrival or their block - is logged as `poll.contact_failed` with the bucket,
the error's message and when EZ Texting listed them, never their phone or name; a
move EZ Texting refuses, as `poll.move_failed` with the lead. Either is counted in
`failed`, and the next goes on. The lead, its conversation and its arrival are one
transaction (`takeIn`), so a failure leaves nothing half-written; they stay in the
group, so the next poll reads them again.

**When it last read EZ Texting.** `ezt_last_read_at` says when the account was last
read, so the health check knows the worker is alive on a quiet account (B06); since
B24 it is the only signal - the checkpoint is no longer written.

**A failed first question does not fail the cycle.** `openLead` catches every
error from `sendOpener`. The lead is committed by then; throwing would leave them
unmoved and gain nothing, and the opener retry sends it ("Retrying a failed
opener"). The refused text is kept as a failed message (`db/outbound.ts`), so the
lead's thread shows it with a red "!", and `openers` in the `poll.tick` line is
lower than `inserted`.

**The first question is rendered before it is sent.** It is the first question
of the flow the lead was started in (`openingQuestion`, `db/flows.ts`; `FLOWS.md`), which
holds the copy, `{first_name}` included. `core/messages.ts` puts in the lead's
first name, or "there" when EZ Texting gave none, and drops the name when
keeping it would push the text past one 160-character segment - a long name
would otherwise cost a second segment on every send. `messages.body` stores the
rendered text, not the template.

**Its message id is the link to the reply.** `sendMessage` returns an id,
stored as `messages.ezt_message_id`; an inbound reply carries that id in its
payload, which is how a reply is tied to the text it answers (`WEBHOOKS.md`).

**Sending is gated on `EZT_SEND_GROUP`.** `sendMessage` throws when it is unset:
it is the switch that stops a poll from texting people. The groups read and the
send gate are separate settings on purpose (`ENVIRONMENT.md`).

### Who is never texted

Two checks stop a contact being messaged, and both save the lead, so the arrival
is still visible:

| Check | What happens |
|---|---|
| EZ Texting has the contact `optOut: true` | Saved with a `suppressed` conversation; blocked with reason `ezt_opt_out` unless we already hold a live block for it; nothing sent |
| The phone is on our `dnc_list`, not released | Saved with a `suppressed` conversation; nothing sent |

The block goes through `blockNumber` (`db/dnc.ts`) like every other - every
path, its reason and what a block does are in `AGENT-WORKSPACE.md`, "Blocking a
number" - inside the lead's transaction, so the lead, its suppressed conversation, the block and its
`dnc.blocked` record commit together. So a number released by START that EZ
Texting then delivers opted out is blocked again, the record keeping what the
row said before; and a number we already hold a live block for is left exactly
as it is - its own reason stands, and nothing is recorded because nothing
changed.

In practice EZ Texting removes an opted-out contact from every group, so the
poller usually never sees one at all; the check is the second line of defence
for a contact that arrives with the flag anyway.

### Reading the log

```
{"ts":"2026-12-03T23:50:24.426Z","level":"info","event":"poll.tick","svc":"worker","bucketId":1,"fetched":3,"inserted":1,"returned":0,"noted":1,"skipped":0,"suppressed":0,"openers":1,"moved":2,"settled":0,"failed":1,"whole":true,"ms":352}
```

One JSON line per bucket read, event `poll.tick` (`LOGGING.md`) - none with no
bucket to read:

| Field | |
|---|---|
| `bucketId` | The bucket |
| `fetched` | Contacts EZ Texting listed for its main group's name |
| `inserted` | New people, saved and started |
| `returned` | People we hold, taken into the bucket again - a new conversation started (B23) |
| `noted` | An arrival recorded and nothing else - held, a wrong number, mid-flow (B23) |
| `skipped` | Listed but not in the group by its id, or listed twice |
| `suppressed` | Blocked - opted out at EZ Texting, on `dnc_list`, or suppressed before: nothing sent; a new person saved with a suppressed conversation, the number blocked if it was not already |
| `openers` | Question 1 sent. Lower than `inserted` and `returned` together means a send failed |
| `moved` | Moved to the in-app group - just taken in, or a move retried |
| `settled` | Unmoved arrivals of people no longer in the main group, marked moved |
| `failed` | People not taken in, or not moved, each with its `poll.contact_failed` or `poll.move_failed` line; read again next poll |
| `whole` | Every page read - false only past the 50-page stop; in a switch-over, every page to the group's end |
| `switchingOver`, `fromBefore` | Only in a switch-over's read (B25): `true`, and how many from before were moved without a text |
| `ms` | How long the bucket took |

In steady state a bucket's line is all zeros but `whole`: its main group holds only
people not yet taken in, and the last cycle moved them. `moved` above `inserted`,
`returned`, `noted` and `suppressed` together means moves were retried. A
`poll.rate_limited` line means the poll stopped on a 429 - the buckets after the
last `poll.tick` were not read this cycle. A `bucket.switched_over` line, once,
means the bucket's switch-over finished: its totals, `moved`, `takenIn` and
`settled`.

### Retrying a failed opener

`worker/retry-openers.ts`, step 3 of the cycle. When EZ Texting refuses or is
unreachable, the poller records the failure and moves on; without a retry the
lead would sit in the database, scored nothing, never contacted - the worst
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

1. **People are found by group membership, never by date**: whoever is in a
   bucket's main group is read, and moved out once taken in.
2. **One person never stops the rest, nor one bucket** - logged, counted, and read
   again next cycle, still in its group.
3. **One cycle at a time**, whatever runs it - the advisory lock.
4. **A failed first question never fails the cycle**; it is kept as a failed
   message.
5. **Never a blocked number, never a second first question, never one more
   than 24 hours late by itself** - only a person, through the resend, sends one
   later.
6. **No text without `EZT_SEND_GROUP`.**
7. **Moved only once taken in, marked moved only once moved**: a failed move is
   retried alone - never a second arrival, never a second text.
8. **A 429 stops the poll**: the rest are read next cycle, where they still are.
9. **No lead without its arrival.** The lead, its conversation, its arrival and
   any block commit together or not at all; an arrival that cannot be written
   takes the lead back, and the contact is read again next poll (rule 2).
10. **What happens to a person is `decideArrival`'s** (B22) - never decided in the
    poller or in SQL; `takeIn` gathers the facts and does what it says, and a
    person we hold who is not started gets the arrival only, never a conversation
    row (B23).
11. **The switch-over first, once** (B25): everyone in antibiotics' group from
    before the two-group read moved without a text, only a contact newer than the
    old checkpoint taken in - then the ordinary read, for good.

## Data

Reads the buckets' groups (`SCHEMA.md`, `buckets`, 041). Writes, through
`takeIn`: `leads` (locked by phone, or saved with `ON CONFLICT (phone) DO
NOTHING`), a `conversations` row (`startConversation`) - and an open one past its
deadline set `expired`, as the sweep would - a `bucket_arrivals` row
(`recordArrival`); then the first question's `messages` row (`db/outbound.ts`),
blocks through `db/dnc.ts` (`dnc_list` and its `dnc.blocked` activity row), and an
arrival's `moved_at` (`markArrivalMoved`, `settleArrivals`). On EZ Texting: each
person it takes in moved to the bucket's in-app group, and that group created once
(`bucket.in_app_group_created`). In `settings`: `ezt_last_read_at` (written every
poll that read EZ Texting) and `poll_interval_seconds` (read every cycle);
`ezt_poll_checkpoint` read only by the switch-over, and `poll_overlap_minutes` not
at all, since B24 - their seeds and fallbacks are in `SCHEMA.md`, "`settings`
rows". The switch-over writes `buckets.switched_over_at` and its `activity_log`
rows (B25). The variables it reads - `EZT_SOURCE`, `EZT_SEND_GROUP` - are in
`ENVIRONMENT.md`; `EZT_GROUP`, optional, only the look at the groups reads, for
antibiotics' main group, once. The look writes the buckets' group columns and
their `activity_log` rows.

## Code

| File | What it does |
|---|---|
| `backend/src/worker/index.ts` | The loop: the cycle's six tasks under `withTryLock`, then the wait |
| `backend/src/db/bucket-groups.ts` | `checkBucketGroups` - the look at the buckets' groups; `setMainGroup`; `readBucketGroups` - the buckets the poll reads; `ensureInAppGroup` - before a bucket's first move (B21) |
| `backend/src/core/bucket-groups.ts` | The groups' rules, pure: `inAppGroupName`, `mainGroupNameRefusal`, `groupChanges`, `groupNamed`, `heldElsewhere` |
| `backend/src/worker/groups.ts` | `groupsLogLines` - what the look logs, each change once |
| `backend/src/worker/poller.ts` | `pollOnce` - every bucket in id order; `pollBucket` - one bucket's read; `readGroup` - every page; `takeInAndMove` - one person; `openLead` (B24); `switchOverBucket` - a cycle of the switch-over (B25) |
| `backend/src/db/switch-over.ts` | `bucketsSwitchingOver`, `readOldCheckpoint`, `markMovedFromBefore`, `recordSwitchOverCycle`, `finishSwitchOver` - the switch-over's rows (B25) |
| `backend/src/core/switch-over.ts` | `SWITCH_OVER_BATCH`, `checkpointTime`, `fromBefore` - its rules, pure (B25) |
| `backend/src/db/take-in.ts` | `takeIn` - taking a person into a bucket, one transaction; `arrivalFacts` (B23) |
| `backend/src/core/arrivals.ts` | `decideArrival` - what happens to a person arriving, pure (B22) |
| `backend/src/db/poll-state.ts` | `markEztRead`, `LAST_READ_AT_SQL`, the two keys - when EZ Texting was last read |
| `backend/src/db/arrivals.ts` | `recordArrival`, `ARRIVAL_RESULTS` - each lead's arrival; `markArrivalMoved`, `settleArrivals` - its `moved_at` (B24) |
| `backend/src/worker/opener.ts` | `sendOpener` - the first question, recorded, its reply window opened |
| `backend/src/worker/retry-openers.ts` | `retryFailedOpeners`, `retryGaveUp` - the backoff and the 24-hour cap |
| `backend/src/db/openers-never-sent.ts` | `findOpenersNeverSent` - which leads never got their first question |
| `backend/src/db/lead-state.ts` | `sinceConversationSql` - a lead's rows since a conversation began; `conversationArrivedSql` - when the person arrived for it (B14) |
| `backend/src/worker/send-waiting-openers.ts` | The resend after an outage |
| `backend/src/core/resend-args.ts` | Its arguments, pure |
| `backend/src/cli/send-waiting-openers.ts` | Its command |
| `backend/src/integrations/ezt-client.ts` | `listContacts`, `groupWithId`, `moveContact`, `toE164`, `sendMessage` - 30-second timeouts; a 429 thrown as `EztRateLimitError`. `listGroups` - the look at the groups, every cycle, and `ensureInAppGroup`; `createGroup` - `ensureInAppGroup` (`EZTEXTING-API.md`, "Groups") |
| `backend/src/db/sql.ts` | `pollIntervalSeconds`, `DEFAULT_POLL_INTERVAL_SECONDS`; `pastExpirySql`, the deadline the sweep and `takeIn` share |
| `backend/src/db/locks.ts` | `withTryLock` |

## Tests

| What | Where |
|---|---|
| The two-group read with everything mocked (B24): what each person is handed to `takeIn` as, in their bucket; who is texted - a person started, new or returning, never one blocked, held, a wrong number or mid-flow; the order - taken in, texted, moved, marked; everyone moved; one not in the group by its id, or listed twice, skipped; every page read before anyone is moved; settling after a whole read, not after one cut short at 50 pages; the in-app group asked for once, not for an empty group; a refused move logged and retried next poll alone; a 429 on a read, a move or the in-app group stopping the poll; only buckets with a group on the account, in id order; one bucket's failing read, or in-app group, never stopping the next; a failed, refused, timed-out or blocked first question; when the read is recorded | `backend/src/worker/poller.test.ts` |
| The switch-over with everything mocked (B25): a contact newer than the checkpoint taken in, texted and moved, everyone from before only moved; no checkpoint - everyone from before; at most 25 a cycle, finished on the cycle that finds none beyond them, the next cycle an ordinary read; only the pages needed read; a move from before refused - not finished; a newer one's refused - finished, its arrival left; a 429 - who was moved marked and recorded; an empty group finished at once; only the bucket switching over, the checkpoint read once, and not at all with none | `backend/src/worker/poller.test.ts`, "the switch-over"; its rules `backend/src/core/switch-over.test.ts` |
| The switch-over against a real database, as production meets it: old leads, contacts never taken in, one newer than the checkpoint taken in and texted, one newer already taken in only moved; two cycles; every old arrival moved, one no longer in the group settled; `switched_over_at` filled, each cycle and the end recorded with the checkpoint; once only. And 042: antibiotics left to switch over on a database with a past, every other bucket and a later one not, nothing else changed; filled in on one with none | `backend/scripts/poller-live-check.ts`, first section; `backend/scripts/switch-over-upgrade-check.ts` |
| The real poll against a real database, from a stand-in account (`backend/scripts/fake-ezt.ts`): a new contact taken in, texted and moved to an in-app group the app made; a failed move retried the next cycle, no second arrival or text; a returning person mid-flow, and one closed as Sold started again; an unmoved arrival settled; a contact of the name's other case, or another source, left alone; two buckets in one read - the lower takes them, the higher holds them, both move them; a bucket whose group is gone not read; a 429 stopping the poll, the rest taken in next cycle | `backend/scripts/poller-live-check.ts` |
| The real poll's arrivals on a real database, and what the table refuses; taking a person in (B23) - every decision of B22's end to end, the rows written and nothing else: a new person started, on the DNC list, released, opted out; someone we hold opted out, suppressed before, closed as each reason, a wrong number since followed by another conversation, finished, expired, answering this bucket's or another's, held by an agent - one since deactivated not - a callback open or done, in review, a review since followed, this bucket in hand; a stale conversation expired then started, or left for the sweep when they are held; the skip; two buckets in one read; two takes of one phone racing, new or known - one lead, one conversation, one arrival | `backend/scripts/arrivals-live-check.ts` |
| One person failing - taking them in refused: the others taken in, texted and moved, `failed` 1, the log line without phone or name, they left in the group; the next poll taking them in | `backend/src/worker/poller.test.ts`, "one person never stops the rest" |
| The look at the buckets' groups: antibiotics' filled from `EZT_GROUP` once, by exact name, and not again - not for a name not on the account, too long or another bucket's; a rename followed, a gone group marked and found, two swapping names; nothing written when it fails; the command's group and the in-app group | `backend/scripts/bucket-groups-live-check.ts`; the rules `backend/src/core/bucket-groups.test.ts`; which calls reach EZ Texting `backend/src/db/bucket-groups.test.ts`; its log lines `backend/src/worker/groups.test.ts` |
| The last read as the health check and "Synced" see it: the row, else the checkpoint's time | `backend/scripts/health-live-check.ts`, `backend/scripts/admin-leads-live-check.ts` |
| The real poll for an opted-out contact, one released by START, one already blocked - the block and its record | `backend/scripts/activity-live-check.ts` |
| The backoff and the three must-nots; a person back for a second bucket - retried with its own first question, the first bucket's reply, sent text and five refused attempts not counted, an attempt at the instant it began counted; a reply since it began still stopping it; its day from its own arrival, not a later held one's; with no arrival, from when the conversation began (B14) | `backend/scripts/retry-openers-live-check.ts` |
| The resend: the leads it takes and those it must not, never twice across runs, the pace, stopping and carrying on, a lead that changes while it runs, one run at a time; a person back for a second bucket, worked in the first - listed and sent its first question, but not once worked since, nor when its own arrival is before the window though a held one is inside it; the second expired without one, listed apart (B14) | `backend/scripts/send-waiting-openers-live-check.ts` |
| The resend's arguments | `backend/src/core/resend-args.test.ts` |
| Antibiotics' group filled by the look, a contact added, read, asked its first question and moved; a second bucket's group set and both read; each test-bucket person added to its group and read by the real poll - held, started, sold, a wrong number - and moved, one person in both in-app groups | `backend/scripts/end-to-end.ts`, steps 21-28 |

## Not done

- **Someone added back during the switch-over is moved without a text.** A
  contact already on the account keeps its `createdAt`, older than the checkpoint,
  so the switch-over takes it for one from before. Only while it runs - under two
  hours for 5,000 - and production's leads are paused for the deploy (B46).
- **The checkpoint, the overlap setting and `EZT_GROUP` stay until B55**, a deploy
  after the switch-over is seen done: the switch-over reads the checkpoint until it
  finishes, and production's first cycle fills antibiotics' group from
  `EZT_GROUP`.
- **A contact that fails every time is read again every poll, for ever** - logged
  each time, never given up on. Nothing after it waits on it; the fix is its cause.
- **A contact of another source stays in the main group**: the read filters by
  `EZT_SOURCE`, so it is never listed, taken in or moved (`BUCKETS.md`, "What
  changes in the code").
- **A backlog is moved at the rate limit's pace.** Each person taken in costs two
  requests to move, beside the read's one per 200 and a text's one, from the
  account's 200 a minute shared with production; past that, a 429 stops the poll
  and the rest go next cycle. Not tried at volume: the test account is production's
  too (`EZTEXTING-API.md`, "Rate limit").
- **Not yet run on the EZ Texting test account** - the move itself was (B20); the
  whole read is B45's, with Jeel.

## Decisions

| Decision | By | Date |
|---|---|---|
| Poll every 30 seconds, not 60 (migration 005) | Jeel | 2026-09-29 |
| A quiet poll still records that it read EZ Texting, so the time says the worker polled | Jeel | 2026-09-28 |
| The opener retry counts each wait from the last failed attempt, and never sends a first question more than 24 hours after the lead arrived | Jeel | 2026-09-28 |
| The poller's block goes through `db/dnc.ts`, like every other | Jeel | 2026-10-01 |
| A first question days late is sent only by hand, after a person has looked at the list - not by changing the retry | Jeel | 2026-10-16 |

## History

- 2026-12-03 · The switch-over: while a bucket's `switched_over_at` is empty - antibiotics', on a database with a past (042) - everyone in its group from before moved without a text, 25 a cycle, only a contact newer than the old checkpoint taken in; finished in one transaction with its record and the checkpoint's value. `EZT_GROUP` optional; the checkpoint, the overlap setting and `EZT_GROUP` go in B55 · B25
- 2026-12-03 · Rewritten for the two-group read: each bucket's main group read whole, everyone taken in, texted when owed, then moved to its in-app group; a move retried alone, unmoved arrivals of people no longer in the group settled after a whole read; a 429 stops the poll; one `poll.tick` per bucket. The checkpoint, the overlap, `assertNewestFirst` and the one-bucket refusal gone - its Not done on returning leads and late contacts fixed by it · B24
- 2026-12-03 · The cycle's first task: a look at the buckets' EZ Texting groups - antibiotics' filled from `EZT_GROUP` once, renames followed, gone groups marked; the poll still reads `EZT_GROUP` until B24 · B21
- 2026-12-02 · The EZ Texting client's group calls and its 429, for the two-group read; the poller unchanged · B20
- 2026-12-02 · Run by the end-to-end script: the real `pollOnce`, EZ Texting's group read at its HTTP edge, and its refusal with a second bucket; `takeInContact` exported for that bucket's contacts until B24 · B43
- 2026-12-01 · Each contact taken in by `takeIn` (`db/take-in.ts`), one transaction - the lead locked or saved, skipped when already arrived in the bucket and not moved, what happens `decideArrival`'s, a stale conversation expired first; `insertLead` and the do-not-call check gone from the poller; `returned` and `noted` on `poll.tick`. With one bucket every phone we hold is still skipped · B23
- 2026-11-29 · The retry and the resend look at the open conversation, not the lead's whole past: replies, texts, failed attempts and a person's work since it began, the day and the window from the person's arrival for it. Until then a person back for a second bucket, who had replied to the first, would never have had a failed first question retried; and a held arrival for another bucket would have restarted the day of a question already late. Timed at 50,000 leads with 183 waiting, the code before and after on the same laptop: the retry's read 1.9 ms before, 2.0 after; the resend's 1.8 and 2.1 · B14
- 2026-11-28 · The retry's 24 hours and the resend's window count from "Received", the newest arrival that made the person new; the resend's own copy of the old rule, `ARRIVED_AT`, is gone · B11
- 2026-11-28 · Each new lead's arrival is written in its transaction - `started`, or `blocked` for a suppressed one (rule 9) · the first record of which bucket a person was taken into · B09
- 2026-11-28 · A new lead starts in its bucket's flow - the one bucket's, looked up once a poll (`onlyBucket`); with a second bucket the poll stops before reading anything (rule 8), until each arrival has a bucket of its own · B08
- 2026-11-28 · Decisions: the quiet-poll row says what it records - it had read "A quiet poll still writes the checkpoint, so its time says the worker polled - since B06 the `ezt_last_read_at` row says it"; since B06 the record is `ezt_last_read_at` ("A cycle") · review of B01-B06
- 2026-11-28 · One contact never stops the rest: each is taken in on its own, a failure logged (`poll.contact_failed`), counted (`failed`) and read again next poll, the checkpoint held just before it. Until then an error in `insertLead`, `isOnDnc` or `startConversation` for one contact failed the whole poll and left the checkpoint where it was. And `ezt_last_read_at`, when EZ Texting was last read, is what health and "Synced" read, in place of the checkpoint row's `updated_at` · B06
- 2026-11-27 · Rewritten to the area template: the cycle's five tasks (it said
  four), the wait after each cycle (it said every 30 seconds); the repeat-lead
  check answered - `createdAt` does not move on a return; the resend's running
  steps moved to `DEPLOY.md`; the production run and task 27's other two
  failures moved here; the first sketch, from `EZTEXTING-API.md`, to History ·
  `docs/DOCS.md` · D16, D12
- 2026-11-23 · `worker/poller.test.ts` reads the checkpoint and the overlap as
  two settings - before, its stub answered every key alike, so neither was ever
  tested; the late-contact gap written down · review Q6, R12
- 2026-11-22 · One cycle at a time, under an advisory lock: a second worker on
  the same database polled and retried beside the first, and sent a retried
  first question twice; `poll_overlap_minutes` read as 5 when it is not above 0 -
  with none, a contact listed a moment late was never taken in · review M14, M16
- 2026-11-12 · With Seri on, the robot's calls first ask whether she can take
  calls · A17
- 2026-10-24 · The robot's calls, the cycle's fifth task, last and on their own
  · T20
- 2026-10-16 · The resend after an outage built: from 2026-10-14 EZ Texting
  blocked the account for two days and every first text failed. The retry did
  what it should - five attempts in about nine hours, then nothing, and nothing
  for a lead more than a day old - so when the account came back the leads of
  those two days had never been asked anything, and never would be. Run on
  production the day EZ Texting unblocked the account: the dry run listed 174
  leads, each with five failed attempts, in two batches - Oct 14, 3:23-5:32 AM,
  and Oct 15, 3:00-5:51 AM, Arizona time; the partner delivers in the early
  morning, and none arrived after the client paused them on Oct 15. None had
  expired. The list was checked, then sent one every 30 seconds - about 87
  minutes. Gaps in the lead ids between the batches are normal: every poll
  re-reads the last few minutes, and an insert that finds the phone held still
  uses up an id · T0
- 2026-10-06 · Every call to EZ Texting gives up after 30 seconds: without a
  limit one hung connection stopped all four tasks the cycle then had, with
  nothing in the logs · review of Phase 5
- 2026-10-05 · The first question read from the flow's first question
  (`FLOWS.md`) - it was `question_1` in `settings` · Phase 5
- 2026-10-02 · Call transcripts fetched in the cycle, its fourth task
  (`TWILIO.md`, "Recordings and transcripts") · Phase 4
- 2026-10-01 · The poller's block through `db/dnc.ts`. It had its own insert,
  `ON CONFLICT DO NOTHING`, the one block that left no record (`AUDIT.md`), and
  a number released by START stayed unblocked when EZ Texting delivered it opted
  out again · Phase 4
- 2026-09-29 · Every 30 seconds, not 60, migration 005: a test with a real lead
  took 108 seconds from adding the contact in EZ Texting to question 1 going
  out - that contact was not listed 47 seconds in, and was 107 seconds in - and
  halving the interval halves the wait for the next check
- 2026-09-28 · Structured log lines (`LOGGING.md`); every successful poll writes
  the checkpoint - before, a quiet account left it standing still, and the
  health check and Admin > Leads reported a healthy worker as stopped; a refused
  first question kept as a failed message - before, a lead with no first
  question showed only as a conversation with no outbound message;
  `worker/opener.ts` shared by the poller and the retry, which each had their
  own copy; every automated send recorded around the send - before, a failed
  write after a send became a "failed" row and the retry sent the first question
  again. The retry built (Phase 3 task 27), and two faults found in its review by
  testing, not reading: the waits counted from the lead's arrival, so for a lead
  older than its schedule every wait had "passed" and all four retries fired on
  four consecutive ticks - four minutes, a short outage burning them all, and
  the branch's own check asserted the extra retry as correct; and nothing
  stopped a late first question - a lead whose first question failed three days
  before was texted as soon as EZ Texting answered, and on the first deploy every
  lead whose first question never went out would have been, however old. Also
  in review: an agent's own refused texts counted as attempts, giving a lead up
  after five minutes, and a lead who replied anyway could be sent question 1
  again, their next answer scored against question 2. Task 27's other two
  failures needed nothing: EZ Texting unreachable mid-poll was already safe -
  the checkpoint moves only when the whole cycle succeeds - and duplicate
  webhooks were already handled by the `(from_number, received_at)` unique
  index (`WEBHOOKS.md`) · Phase 3
- 2026-09-22 · EZ Texting seen removing an opted-out contact from every group: a
  number that texted STOP was struck through and left with no groups; the
  expiry sweep added to the cycle (`STATE-MACHINE.md`)
- 2026-09-19 · Verified: EZ Texting does not allow two contacts with the same
  number (`EZTEXTING-API.md`). Repeat leads made a future item, not Week 2
  (CLAUDE.md §10, "Future: repeat leads"); the decided rules were in
  `STATE-MACHINE.md`. The plan was to look up a known phone's newest
  conversation and apply those rules instead of skipping it, keeping
  `leads.phone` unique and adding a conversation to the existing lead, once a
  check showed whether a re-delivery moves `createdAt` - add, through the API,
  a contact that already exists in the group and see. Checked 2026-11-27: it
  does not
- 2026-09-10 · The poller first sketched, in `EZTEXTING-API.md`, before it was
  built: every 45 s, the checkpoint (now minus an hour at first), pages of
  `GET /v1/contacts?filters[groupName][like]=weightloss&filters[source][eq]=API&sort=createdAt,desc&size=50`
  read down to the checkpoint minus 5 minutes, the group checked by exact name,
  an opted-out contact saved `suppressed` with a `dnc_list` row, a new lead
  given an `open` conversation at step 1 and a `send_opener` job, the checkpoint
  set to the newest `createdAt` seen - never advanced on an error, one poller
  only, fetched, inserted, skipped and the time logged each tick. Built
  differently: the interval from `settings` (30 s since migration 005), no job
  queue - the first question
  sent in the same cycle - the group and source from `EZT_GROUP` and
  `EZT_SOURCE`, a phone already on `dnc_list` saved suppressed too, the
  conversation on the active flow's first question, and the checkpoint written
  on every successful poll · Phase 1
