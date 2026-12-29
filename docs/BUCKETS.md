# Several buckets (Phase 8)

**Status:** In progress - Part 1 on production since 2026-12-12 (B46), and its cleanup
(B13, B52, B55) the same day; antibiotics the only bucket, the second on the
client's content

The phase is three parts, each able to go live on its own:

| Part | What | Status |
|---|---|---|
| 1 | Several buckets at the same time - tickets B01-B58, [`bucket-tickets/README.md`](bucket-tickets/README.md); the second bucket's tickets wait on the client ("Not done") | On production 2026-12-12 (B46), its cleanup the same day; the second bucket waits on the client |
| 2 | Upload a list of past customers and call them - its own phase since 2026-12-14, Phase 9, [`CALL-LISTS.md`](CALL-LISTS.md) | Moved 2026-12-14 |
| 3 | Screens that make setting up a bucket easy - after Parts 1 and 2 are in use | To do |

A **bucket** is one campaign: the EZ Texting group its leads arrive in - and, for
the first bucket, someone we do not know who rings our number, made a lead there
(`PAY-PER-CALL.md`) - its text questions, what Seri knows for it - its calls are Seri's - and its missed-call
text. No bucket has a robot call script: every call is Seri's, antibiotics' too
(B54). The app runs one bucket today, antibiotics; this is the agreed design for
running several at once. Every ticket built from it updates this doc in the same
commit, so it always says what is decided, what is built and what is not. The code
it changes is spread across `backend/src` - "What changes in the code", below.

## How it works

### What each bucket has

- the EZ Texting group its leads arrive in, and its second group, "<main group> - In
  app";
- its text questions - a flow (`FLOWS.md`);
- its call lines: the voicemail message, the link text and the stop line and words,
  the hold and busy lines and the voice - what Seri's calls say outside her own
  words;
- its missed-call text;
- what Seri knows for it - a knowledge pack ("Seri with several buckets");
- its own switches: texts and calls - its calls Seri's, so one switch for them
  (B58). A new bucket starts with both off.

The antibiotics bucket becomes the first bucket: today's flow belongs to it, and every lead today is recorded as having arrived in it ("The
database"). It keeps working exactly as today; that is checked before each step goes
live.

### One person, one lead

One person can be in more than one bucket. One person stays one lead, as today
(`STATE-MACHINE.md`, "A number that comes back": "One person is always one lead
row"):

- each bucket a person joins adds a **conversation** to their lead, with that
  bucket's questions, answers, score and automated call;
- the queue shows them once, with their current bucket - the bucket of their newest
  conversation - and the same agent works them across buckets;
- the lead page and timeline show every bucket they have been in - as badges, the
  current one first and a held one marked, with more than one bucket - and the
  message box says whose questions an agent's text would stop - built by B30
  (`AGENT-WORKSPACE.md`, "The lead card");
- a STOP or a do-not-call blocks the number in every bucket.

Rejected: a lead per person per bucket. Dana would be two rows in the queue, two
agents could each pick one and both call her the same day, her history would be
split across two pages, and `leads.phone` would stop being unique - so every lookup
by phone (a text reply, an incoming call, the DNC list) would have to choose between
her leads.

### Active in one bucket at a time

A text reply such as "2" carries no sign of which question it answers, so a person
only ever has one bucket's questions open. The database already allows only one open
conversation per lead (`one_open_conversation_per_lead`, `SCHEMA.md`), which is this
rule.

When a person arrives in a new bucket:

| Their other bucket | What happens |
|---|---|
| Active: text questions still open, an agent holding them, an open callback, or a review conversation | Nothing is sent for the new bucket: no texts, no automated call. They go into the agents' queue as **Needs review · 2 buckets**; the first bucket carries on as normal, so their replies answer its questions |
| Finished or expired | The new bucket starts as normal: its first question, then its automated call |
| Number on the DNC list, or opted out in EZ Texting | Nothing, ever |

An agent who opens a person tagged **Needs review · 2 buckets** sees both buckets on
the lead page and calls them; the tag clears as soon as an agent picks them up.
Nothing starts the new bucket's questions later by itself. Built by B28
(`TWO_BUCKETS_SQL`; `QUEUE.md`, "Who is in it" and "The tag"): in the queue on that
alone, never past the DNC bar, until a pick-up after the arrival - one from before
it, by an agent who held them as they arrived, was the first bucket's. On Admin >
Leads they read Needs review until then, over Closed and Working, which were the
first bucket's - built by B29 (`ADMIN-LEADS.md`, "A person held for a second
bucket").

These rows, and those of the next section, are one pure function, `decideArrival`
(`backend/src/core/arrivals.ts`) - built by B22, each row a unit test; taking a
person in acts on it - built by B23 (`takeIn`, `db/take-in.ts`), the poller's one
transaction for every contact; the two-group read brings each person to it, from
every bucket's main group - built by B24. In order, first that holds wins: **blocked** - on the DNC list, opted out
in EZ Texting, or their newest conversation suppressed; **wrong number** - their
newest Closed, still in force, a wrong number; **mid-flow** - this bucket's questions
open and not past their expiry; **active** - held, or mid-flow when it is this bucket
that is active (below); otherwise **started**. An open conversation past its expiry
counts as expired: it is expired first, and the person starts. A person already
known who is not started gets the arrival only - never a conversation row, which
the reply flow and the screens would read as their newest.

**The same bucket again** - the partner sending someone to the bucket they are
already in: their questions open, **mid-flow**; finished, a new conversation there,
as for any new lead; and active in this bucket itself - an agent holding them, an open
callback or a review conversation, this bucket's being their newest - **mid-flow**
too, not held: there are not two buckets, so neither the **Needs review · 2 buckets**
tag nor a new "Received" is right. Decided in B22, as decision 2 speaks of a person's
new bucket.

### A closed lead joins a new bucket

**Closed** belongs to the whole lead and keeps it out of the queue until one of four
things reopens it (`CLOSED_SQL`, `db/lead-state.ts`). With one lead per person, a lead
closed in antibiotics would stay hidden when it joins weight loss. And Closed alone
could not say whether the bucket should start: it stood for Sold, Not interested and
Wrong number alike.

So **Closed asks why.** Pressing Closed in Wrap up opens a popup with three
choices; the agent picks one and it is saved with the outcome. DNC is unchanged.
Built - B04 (`AGENT-WORKSPACE.md`, "Dispositions"); what a new bucket does with the
reason is B22.

| Closed as | When the person joins a new bucket |
|---|---|
| **Sold** | The new bucket starts: its questions and its automated call, and the lead reopens the normal way, for example when they answer |
| **Wrong number** | Nothing: the phone is not that person |
| **Not interested** | The new bucket starts - they said no to one product, and the partner sent them for another on purpose |

DNC is the outcome for "never contact again": it blocks every bucket, texts and
calls. The reason also lets Admin count leads sold (B05).
A lead closed before Closed asked why - no reason saved - starts a new bucket; one
saved as the retired `wrong_number` does not.

### Finding people: two groups per bucket

**The problem.** EZ Texting keeps one contact per phone number, and a contact can be
in many groups at once. When a contact already on the account joins another group,
nothing on it moves: its `createdAt` stays as it was and there is no `updatedAt`
(`EZTEXTING-API.md`, "One contact per phone number"). The poller finds new contacts
by `createdAt`, so it would never see a known person join a bucket.

**The plan - the client said yes, 2026-12-02.** Each bucket has two groups:

1. **Antibiotics** - the partner adds new leads here, as today.
2. **Antibiotics - In app** - the app moves each person here once it has taken them
   in. Its name is the main group's with " - In app" after it (Jeel, 2026-12-03). EZ
   Texting takes a group name of 25 characters at most (B20), so a main group's is 16
   at most. The app finds this group on the account by that name, or creates it with a
   note, once, then reuses it (`ensureInAppGroup`, B21) - first at the switch-over
   (B25).

Each bucket holds both groups by id and name (`SCHEMA.md`, `buckets`; B21).
Every bucket's main group is set with `npm run bucket -- group` (`ADD-A-BUCKET.md`);
antibiotics' was filled by the worker from `EZT_GROUP`, once, at production's first
cycle after Phase 8's deploy - a fill retired with the variable by B55. At the start
of every cycle the worker looks at the account's groups - one request - and matches
each group a bucket holds by id: a renamed group is followed, a gone one marked
missing, which health shows, and the read skips that bucket until a group is set
again (`POLLER.md`, "The worker cycle").

Every cycle, for each bucket, in bucket id order, the poller - built by B24
(`POLLER.md`, "A cycle"), reaching production with the switch-over (B25), in Phase
8's deploy:

1. reads **everyone** in the bucket's main group - only people not yet taken in,
   since the rest were moved out - with no date cutoff, every page before anyone
   is moved, each confirmed in the group by its id;
2. reads each one alone - EZ Texting's list lags a minute or more behind a move,
   so someone just moved out is listed again; out of the group by that read, they
   are left alone (B56) - and takes the rest in by the rules above, writing the lead
   and conversation first, and sends the first question when one is owed;
3. moves them to "- In app": added there, then removed from the main group, through
   the group endpoints - both tried on the test account (B20, `moveContact`;
   `EZTEXTING-API.md`, "Groups") - and marks their arrival moved. A move is two of
   the account's 200 requests a minute (`EZTEXTING-API.md`, "Rate limit"): a 429
   stops the poll, and the rest are read next cycle, still in the group.

A person arriving in two buckets in one read goes to the older bucket - the lower
id; the other holds them.

Example, two buckets, so four groups:

| When | Antibiotics | Antibiotics - In app | Weight loss | Weight loss - In app | What the app does |
|---|---|---|---|---|---|
| Nov 2, 10:00 - partner adds Dana | Dana | | | | - |
| 10:00:30 - poll | | Dana | | | New: her lead, antibiotics question 1, moved |
| Nov 4 - partner adds Dana to weight loss | | Dana | Dana | | - |
| 30 seconds later - poll | | Dana | | Dana | Antibiotics still open: nothing sent, **Needs review · 2 buckets**, moved |

- **Never texted twice.** The person is saved and texted before the move, and
  their arrival marked moved only after it. If the move fails they are read again
  next cycle, and the app sees it already took them in for that bucket - an arrival
  not yet moved - and only moves them. After every whole read, an unmoved arrival of
  someone no longer in the group is marked moved, so a later return is never taken
  for a move to retry (`POLLER.md`, "Why each piece is there").
- **The switch-over** - built by B25 (`POLLER.md`, "The switch-over - a record"). When the
  new poller first runs, everyone already in the Antibiotics group is moved to
  "Antibiotics - In app" without a text: the leads the app has already taken in,
  and older contacts it never took in. Only a contact newer than the old poller's
  last checkpoint is taken in as usual, so nobody arriving at that moment is lost.
  Only people added after that are new. It moves 25 a cycle, half the account's
  requests a minute; it runs once, while `buckets.switched_over_at` is empty -
  antibiotics only, on a database with a past (042) - and is recorded each cycle
  and when it finishes, with the old checkpoint's value. It ran on production after
  Phase 8's deploy; its code went in B55, with the checkpoint row (046).
- **What it also fixes.** A number the partner sends again lands in the main group
  again and is seen - the repeat-leads check (`STATE-MACHINE.md`, "A number that
  comes back") is answered by this. So is review R12 (`POLLER.md`): a contact moved
  into the group by hand more than 5 minutes after it was created is never taken in
  today.
- **What it needs.** Nobody uses a bucket's main group for anything else, such as
  sending campaigns to it, since people do not stay in it. True of antibiotics
  today: its group is dedicated, pulled from by us and never sent to by the client
  (review D1, `REVIEW-2026-11-22.md`; `WEBHOOKS.md`, "A lead's reply to another
  campaign").

### Switching a bucket on

Built by B26 (`POLLER.md`, "Why each piece is there"). While a bucket's texts are
off, the poller leaves its group alone and people wait there; the first-question
retry and the resend leave its conversations alone too (`OPENERS.md`). Switching
texts on - `npm run bucket -- texts <key> on`, or the Texts card on Admin >
Configuration (B32; `ADMIN.md`, "The texts and calls switches"), each change in
the activity log - takes in everyone waiting at the next read, as on any read: each gets the first
question, however long ago they arrived. Switching on is a person's decision,
like the resend after an outage (`OPENERS.md`, "Resending after an outage"); the
24-hour limit stays for what the app does by itself, the opener retry. The rules
above still hold for each: a blocked number gets nothing, and someone active in
another bucket is held. Switching off stops people being taken in; a conversation
already going goes on, its replies answered, as a call already going goes on when
its bucket's calls are switched off.

This is not the switch-over of the antibiotics group (above): that group holds every
lead the app has already taken in, so they are moved to "- In app" without a text. A
new bucket's group holds only people the app has never taken in.

### What follows the lead's bucket

| What | With buckets |
|---|---|
| The first text | The bucket's own first question |
| Replies | The conversation stays on its bucket's questions to the end |
| Score and tier | The bucket's own points, on the one shared scale: its best answers reach 100 (`FLOWS.md`: no lead may pass 100), and HOT, WARM and LOW mean the same in every bucket |
| The queue and Admin > Leads | One list for everyone, with a Bucket column and a Bucket filter - built by B27 and B29. A person's "Received" date is their newest arrival, so someone who comes back for a new bucket counts as new today - built by B11 (`QUEUE.md`, "When a lead was received"); on Admin > Leads a held person counts under Needs review |
| Automated calls | Seri, with the bucket's pack and call lines; switched on or off per bucket - one switch, its calls (B58). With its calls off a bucket places no lead's call - its call lists go on (`CALL-LISTS.md`), and Seri still answers calls to us (F47) and calls back whoever hung up on her (F48); while OpenAI is down the dialler waits; if Seri fails during a call, or cannot take one that is answered, a goodbye line is said and the lead goes to the top of the agents' queue as a call back due now - built by B51 and B54 (`AI-AGENT.md`, section 3). "Worked" means worked since this bucket's conversation began, so a new bucket counts as a new lead and gets its own call |
| Missed-call text | The bucket's own wording |
| Seri | The bucket's knowledge pack; she calls its leads while its calls are on |

### Seri with several buckets

There is one Seri, handed the call's bucket's knowledge pack on each call - the bucket
of the conversation the call is for (B15) - built by B40 (`AI-AGENT.md`, section 2).

| Part of Seri | Same for every bucket | Per bucket |
|---|---|---|
| Her voice and way of talking | ✓ | |
| Her rules: no prices, no medical advice, two clear no's end the call | ✓ | |
| How she books call backs and puts people through | ✓ | |
| Brand, the offer, how she introduces herself | | ✓ |
| Approved answers and the product list | | ✓ |
| Stop line, link text and voicemail message - the bucket's call lines | | ✓ |

- A lead never hears another bucket's offer or answers.
- A bucket with no pack yet is never hers, so none of its leads is called - built by
  B40 and B54.
- Each bucket's calls switch is hers; with it off, the bucket places no lead's calls - its call lists go on - built
  by B35 and B54 as a switch of her own (`buckets.ai_agent_on`, 039), joined into the
  calls switch by B58 (044; `AI-AGENT.md`, section 7): a call goes to her only when
  its own bucket's calls are on, and they can be switched on only for a bucket with a
  pack, with her key set.
- A problem with one bucket's Seri stops only that bucket's calls - built by B41
  (`AI-AGENT.md`, section 6, "The check before calling"): its last three calls of hers falling
  back hold back that bucket alone for 15 minutes; OpenAI not answering holds back
  every bucket whose calls go to her, and no other. Each hold is logged with its
  bucket; the other buckets' calls go on.
- A broken pack stops the API, as a broken knowledge file did: packs are compiled in
  and every pack is checked by the tests before any merge, so a broken one never
  reaches the server - built by B36, and a bucket naming a pack not compiled in stops
  it too (`AI-KNOWLEDGE.md`, "Packs").
- An improvement to how she talks, listens or books call backs helps every bucket at
  once.

What is built in for antibiotics today - the eDrugstore brand, the "up to 25% off"
offer, some answers - moves into the antibiotics pack once, as part of this work:
copied there word for word by B37 (`AI-KNOWLEDGE.md`, "The campaign"), and read from
there by speak and understand (B38), safety and the policy (B39). A
new bucket's Seri is copy, edit, test, then switch on: it needs its own approved
answers and a round of testing before its calls go on - its own test cases, run
with the ones every pack shares (`npm run ai:eval:speak -- <pack>`, `ai:eval:understand`)
- built by B42 (`AI-BRAIN.md`, "Tests").

### Adding a bucket

What the client gives for a new bucket, and the steps that add it - the migration,
its groups, its Seri pack, the tests and the switches - are `ADD-A-BUCKET.md`.

## Rules

1. **One person, one lead.** `leads.phone` stays unique; a bucket adds a
   conversation, never a lead.
2. **Active in one bucket at a time.** A person with one bucket active gets nothing
   from another until it is not.
3. **Never texted twice.** A person is saved before they are moved, and a person
   already taken in for a bucket, not yet moved, is only moved.
4. **Antibiotics keeps working exactly as today** at every step; checked before each
   step goes live.
5. **Each fact lives in one place.** What a new table takes over moves into it in
   the same migration, and the old column or row is then removed - its values
   copied first, so nothing is lost (`AUDIT.md`).
6. **The database enforces the rules,** not only the code: every link a foreign
   key, every "only one" a unique index, every fixed set of values a check.
7. **History is add-only,** as everywhere else: arrivals and outcomes are never
   deleted or rewritten - an arrival only has its `moved_at` filled in, once - and
   every switch is recorded in `activity_log`.
8. **Tags stay computed** from the tables, never stored (`QUEUE.md`).

## Data

### The database

Every database change is a new numbered migration - the next number is in
`WORKFLOW.md`, "Where the files stand". Rules 5-8 apply. When each table is built, its columns move into `SCHEMA.md` (B07, B09); until
then they are here.

**New: `buckets`** - one row per campaign. Built by B07 with `key`, `name` and
`created_at` (`SCHEMA.md`, `buckets`); each column below comes with the ticket that
first reads it.

| Column | What |
|---|---|
| `ezt_group_id`, `ezt_group_name`, `ezt_in_app_group_id`, `ezt_in_app_group_name` | Its main group and its in-app group by id and name, with when each was found gone - built by B21 (041, `SCHEMA.md`, `buckets`) |
| `switched_over_at` | When its switch-over finished - built by B25 (042, `SCHEMA.md`, `buckets`); empty only for antibiotics on a database with a past, until its switch-over is done; a new bucket's filled when it is made |
| `knowledge_key` | Seri's pack, the folder `backend/src/ai/knowledge/<key>/`. Her knowledge stays in the repo, changed by a reviewed PR. Built by B36 (`SCHEMA.md`, `buckets`); empty, no pack, and Seri never calls the bucket |
| `missed_call_text`, `missed_call_speech` | Copied from `settings.message_missed_call` and the code's line - built by B33 (`SCHEMA.md`, `buckets`); the settings row deleted by 045 (B13) |
| `texts_on`, `calls_on` | Its two switches, each change in `activity_log`. `texts_on` built by B26 (043); `calls_on` by B34, with `calls_since`, when it was last switched on - Seri's too since B58: her own, `ai_agent_on` (B35, 039, copied from `settings.ai_agent`), joined into it by 044 (`SCHEMA.md`, `buckets`) |
| `voicemail_body`, `link_text`, `opt_out_body`, `opt_out_words` | Its call lines, read by Seri's calls - one place for every bucket. Built by B50 (`SCHEMA.md`, `buckets`): copied from each bucket's script; the script's copy dropped by 045 (B13) |
| `hold_body`, `hold_next_body`, `hold_place_body`, `busy_body`, `voice` | Her transfer's lines and the voice, so every call says its own bucket's. Built by B53 (`SCHEMA.md`, `buckets`): copied from each bucket's script; the script's copy dropped by 045 (B13) |

**New: `bucket_arrivals`** - add-only, one row each time the poller takes a person in
for a bucket. Built by B09 - its columns, checks and triggers are `SCHEMA.md`'s,
`bucket_arrivals`; the poller writes one for each person it takes in (B23), and a
phone already arrived in the bucket, not yet moved, is skipped. What each `result` means:

| Result | When |
|---|---|
| `started` | A new conversation in this bucket |
| `held` | Active in another bucket - the **Needs review · 2 buckets** tag |
| `blocked` | On do-not-call or opted out |
| `wrong_number` | Closed as Wrong number, or the retired `wrong_number` - the phone is not that person ("A closed lead joins a new bucket") |
| `mid_flow` | Already answering this bucket's questions - or this bucket already in hand: an agent holding them, an open callback, or its review (B22) |

One arrival without `moved_at` per person and bucket (a unique index): a move that
failed is retried on the next read, never a second arrival and never a second text.
The first arrival is what `leads.source` and `ezt_added_at` hold - 028 wrote one
per existing lead from them, and since B11 "Received" and "Source" are read from the
arrivals, not from those columns; `group_id` and `group_name` are the bucket's group
(B21). Then those columns went - 045 (B13), each checked against the lead's first
arrival first; so did `leads.previous_lead_id`, never used (`SCHEMA.md`).

**Changed:**

| Table | Change |
|---|---|
| `flows` | `bucket_id`, required, and one active flow per bucket in place of one overall - built by B07 and B08 (`SCHEMA.md`, `flows`). `flows.ezt_group`, never read, dropped by 045 (B13) |
| `call_scripts` | `bucket_id`, required, and one active script per bucket - built by B07 (`SCHEMA.md`, `call_scripts`); `call_scripts_one_active`, one overall, dropped (032, B18). No script is active since 040 (B54): the rows stay, the record of past robot calls. The voicemail, link and stop lines (B50), the transfer's lines and the voice (B53) are the bucket's - the script's copy dropped by 045 (B13) |
| `conversations` | No new column: the bucket is its flow's, so the two cannot disagree. `flow_id` is required - built by B07 |
| `calls` | `conversation_id` on a lead's automated call, required, the lead's own (030, B15); a list call has none (048, C02). One per conversation (`calls_one_automated_per_conversation`, 030), keeping its `not_placed` exception; one per lead dropped (031, B17) |
| `dispositions` | `reason` - why a Closed was closed - and `conversation_id`, the bucket it closed: built by B04, so in `SCHEMA.md`. A Closed counts for that conversation only (B19). The route requires the reason since B52, the deploy after |
| `settings` | `message_missed_call` and `ai_agent` move into `buckets` - built by B33 and B35, each row kept for the old code until 045 (B13) deleted it. The robot's hours stay one setting for all, unless the client answers otherwise |

The antibiotics bucket is made by 026 (B07); each column above is filled in for it
by the migration that adds it.

## Code

### What changes in the code

| Area | Today | With buckets |
|---|---|---|
| Which group is read | Each bucket's main group, from the database, kept by the worker's look every cycle - built by B21 and B24 (`db/bucket-groups.ts`); antibiotics' filled once from `EZT_GROUP` on production's first cycle, the variable retired by B55 | Unchanged |
| How new people are found | Everyone in each bucket's main group, then moved to "- In app" - built by B24 (`POLLER.md`), after antibiotics' switch-over, once (B25); on production, `createdAt` newer than a checkpoint until Phase 8's deploy | Unchanged |
| Which contacts count | Only the source in `EZT_SOURCE` - `API` in production | Unchanged; a contact of another source is left where it is |
| `leads` | One per phone (`phone` unique, 001) | Unchanged |
| `conversations` | One open per lead (001) | Unchanged; its bucket comes from its flow |
| `flows` | One active per bucket (`flows_one_active_per_bucket`, 026-027, B08); `ezt_group` dropped by 045 (B13) | Unchanged |
| `call_scripts` | None active: every call is Seri's - built by B54 (040), the code that read a script removed | None |
| `calls` | One automated call per conversation (`calls_one_automated_per_conversation`, 030), so each bucket gets its call - built by B15 and B17 | Unchanged |
| Missed-call text | One per bucket, and the line too; a number with no lead hears a neutral line - built by B33. Since Phase 10 a number with no lead is made one, in the first bucket, and hears its line; only a hidden number or a call-list customer nobody could take hears the neutral one (`PAY-PER-CALL.md`) | Unchanged |
| Seri's knowledge | A pack per bucket, `knowledge/<key>/`, compiled in and checked at start-up - built by B36; antibiotics' the only one. The campaign - brand, offer, introduction - in the pack, word for word (B37), read from there by speak, understand, safety and the policy (B38, B39); every pack has the ids the code names. Each call takes its bucket's pack, and a bucket with none is never called - built by B40 and B54 | A pack for each new bucket, with its Seri (B49) |
| Calls switch | One per bucket, `npm run bucket -- calls <key> on\|off` - built by B34 (`AUTO-CALLS.md`, "A bucket's switch") - or Admin > Configuration's Calls card - built by B32; its calls Seri's - built by B53 and B54 - and so her switch too: her own per bucket (B35, B31) joined into it by B58 (`AI-AGENT.md`, section 7) | Unchanged |
| A call's stop line and words, voicemail, link text | The bucket's - built by B50 (`SCHEMA.md`, `buckets`) | Unchanged |
| Queue, Admin > Leads | A Bucket column and filter on both, shown with more than one bucket (B27, B29); the queue's **Needs review · 2 buckets** tag for a held person (B28), and Admin > Leads' Needs review for them (B29) | Unchanged |
| The lead page | The person's buckets as badges on the header and the timeline page, a held one marked, and the message box naming the bucket a text would stop - with more than one bucket - built by B30 | Unchanged |
| Wrap up's Closed | Asks why - Sold, Not interested or Wrong number - and saves it with the outcome (B04) | The reason decides whether a new bucket starts (B22) |
| A closed lead | Reopened by four things (`CLOSED_SQL`) | Also by a new bucket starting, when closed as Sold or Not interested |
| Admin > Configuration | One bucket at a time: a Bucket picker at the top with more than one; each card that is the bucket's names it - its texts, scoring, call lines, calls switch - and the shared ones say so - built by B31 (`ADMIN.md`, "One bucket at a time"); the bucket's texts and calls switches, on refused where it could do nothing - built by B32; Seri's own card gone, her calls the Calls card's - B58 | Unchanged |

Which ticket changes which file, in which order, is the tracker's,
[`bucket-tickets/README.md`](bucket-tickets/README.md), "The order" - the order that
counts, split finer than the three steps of Part 1: buckets and texts first, then
calls per bucket - Seri's for every new bucket - then Seri per bucket.

## Tests

| What | Where |
|---|---|
| Every constraint of each new migration, against a real Postgres | A live check, as for every migration since 012 |
| A migration that fills in existing rows, on a copy of today's data | The upgrade check (B03) |
| Each row of the arrival tables above | Unit tests on `decideArrival`, one per row and per decision, and the order when several hold - built by B22 (`src/core/arrivals.test.ts`, every branch covered) |
| Two buckets end to end: a held person, each bucket's words, calls only where on, every call Seri's | `npm run e2e`, across a test bucket - built by B43 (`TESTING.md`, "The end-to-end script"); the real poller reading both buckets' groups from a stand-in account, each person moved - since B24 |
| The template a new bucket's migration is copied from: run as it is, everything off, a lead walked to 100 through its flow; not read with no group set | `scripts/bucket-template-live-check.ts` - built by B44 (`ADD-A-BUCKET.md`) |
| The two-group read on a real database: taken in, texted, moved; a failed move retried alone; a return held or started; two buckets in one read; settling; a 429; a bucket whose group is gone not read | `scripts/poller-live-check.ts`, `src/worker/poller.test.ts` - built by B24 |
| 042 leaving antibiotics to switch over only on a database with a past; 046 deleting the old checkpoint only once every switch-over is finished and its record keeps the value. The switch-over's own checks went with its code (B55) | `scripts/switch-over-upgrade-check.ts`, `scripts/retire-checkpoint-upgrade-check.ts` |
| Each bucket's two groups: 041's rules; no group filled by the worker's look by itself (B55); the command's group and its refusals; the in-app group held, found or created once; a rename followed, a gone group marked and found, health's `groups` check; a failed look writing nothing | `scripts/bucket-groups-live-check.ts`, the rules `src/core/bucket-groups.test.ts` - built by B21, and run once on the test account (B21's As built) |
| Every path on the test account and the dev number | B45, done 2026-12-06 - eighteen lines with a real phone: what it found, its "As built" - the list's lag fixed by B56 |
| The antibiotics bucket exactly as today, before each step goes live | The gates in the tracker, "The rules every ticket keeps" |

## Not done

The tracker has every ticket's state. Beyond Part 1's tickets:

- **Waiting on the client.** The tracker's "Waiting on" says which tickets each
  blocks.
  - *Staff:* will the same call center staff handle every bucket, or each bucket its
    own team? A team per bucket means the queue, the transfers and who is free are all
    split by bucket. The calling hours are the same for every bucket (Jeel,
    2026-12-02).
  - *Calling number:* one phone number for all buckets, or one each? A number per
    bucket means more setup.
  - *Brand:* is every bucket the eDrugstore brand? A different brand needs a
    different introduction for Seri, and maybe a different name.
  - *The next bucket:* which comes next, and when can the client send its content
    (`ADD-A-BUCKET.md`, "Before you start")?
- **Part 2: upload a list and call it** - its own phase, Phase 9: [`CALL-LISTS.md`](CALL-LISTS.md).
- **Part 3: easy setup - later.**

### Part 3: easy setup

With several buckets, sending every wording change through a developer gets slow.
Part 3 adds screens for everyday changes, on one rule: **the screens change what Seri
and the call lines say, never how they behave.**

- A new bucket by copying an existing one, its EZ Texting group picked from a list,
  everything starting off.
- Editing the words of the texts, the call lines, and Seri's approved answers,
  products and offer - saved as a draft first.
- Checks before anything goes live: each text in one message (160 characters) and
  keeping the STOP wording; each Seri answer checked for prices, medical advice and
  made-up offers, with at least three example questions.
- "Check Seri": her answers tested before they go live; publishing stays locked
  until she passes.
- "Test on my phone": the bucket's first text, or a Seri call, to a
  superadmin's own phone.
- Publishing keeps every version, who changed what and when, with a one-click
  restore.
- A checklist and switches per bucket.

What stays with a developer: adding or removing questions, points and the order of
questions, Seri's rules and way of talking, and a new bucket's first Seri setup -
rare changes, where a mistake breaks a live bucket.

Still open: who may edit wording - superadmins only is suggested, with Seri's answers
kept to one person. This reverses "Admin is read-only" (`ADMIN.md`) for wording
only, and is decided when Part 3 starts.

## Decisions

| Decision | By | Date |
|---|---|---|
| Each bucket has its own text questions, robot script and Seri answers | Client | 2026-11-25 |
| One person can be in more than one bucket, with no restrictions | Client | 2026-11-25 |
| Part 1 comes first; Part 2 is on hold | Jeel | 2026-11-27 |
| A person is active in one bucket at a time. Arriving in a second bucket while the first one's text questions are open sends nothing, and puts them in the queue as **Needs review · 2 buckets** | Jeel | 2026-11-27 |
| One person is one lead. Each bucket they join adds a conversation to that lead, and the same agent works them across buckets | Jeel | 2026-11-27 |
| Pressing Closed opens a popup asking why: Sold, Not interested or Wrong number. A new bucket starts for a lead closed as Sold or Not interested, never for Wrong number. The popup and the reason built - B04 | Jeel | 2026-11-27 |
| One score scale for every bucket: each bucket's points are written so the best answers reach 100, and the tiers - HOT 75-100, WARM 45-74, LOW 1-44 - stay shared, so one queue sorts fairly | Jeel | 2026-11-27 |
| Switching a bucket's texts on texts everyone who waited in its group while it was off, however long ago they arrived | Jeel | 2026-11-27 |
| The database is kept clean: each fact in one place - what moves to a new table is copied, then removed from the old place - and every rule enforced by the database itself | Jeel | 2026-11-27 |
| The **Needs review · 2 buckets** tag clears when an agent picks the person up, as Inbound reply does; on Admin > Leads a held person counts under Needs review. The queue's tag built - B28; Admin > Leads' status - B29 | Jeel | 2026-11-27 |
| "Active" in a bucket means: its text questions are open, or an agent holds the person, or they have an open callback, or a review conversation - an active person's new bucket is held | Jeel | 2026-11-27 |
| A person's "Received" date is their newest arrival, so someone who comes back for a new bucket counts as new today. Built - B11 | Jeel | 2026-11-27 |
| "Worked" means worked since this bucket's conversation began: a new bucket counts as a new lead and gets its own call | Jeel | 2026-11-27 |
| New buckets have no robot call script: their calls are Seri's. While OpenAI is down the dialler waits; if Seri fails during a call she says one goodbye line and the lead goes to the agents. Antibiotics keeps its robot script as it is | Jeel | 2026-11-27 |
| A lead closed before Closed asked why (no reason saved) starts a new bucket; one saved as the retired "Wrong number" does not | Jeel | 2026-11-27 |
| A person arriving in two buckets in one read goes to the older bucket (the lower id); the other holds them | Jeel | 2026-11-27 |
| A broken knowledge pack stops the API, as today - packs are compiled in and checked by the tests before any merge, so a broken one never reaches the server | Jeel | 2026-11-27 |
| The app creates each bucket's second group itself, once, then reuses it - only after the client's OK | Jeel | 2026-11-27 |
| Two groups per bucket: the app moves each person it has taken in from the bucket's main group to its second group | Client | 2026-12-02 |
| At the switch-over, everyone already in the Antibiotics group moves to its second group without a text - old contacts the app never texted too; no question for the client | Jeel | 2026-12-02 |
| Automated calls keep today's hours for every bucket | Jeel | 2026-12-02 |
| The second group is "<main group> - In app", "Antibiotics - In app" - in place of "<Bucket> - Added to app", chosen 2026-12-02, which EZ Texting refuses: "Antibiotics - Added to app" is 26 characters, over its 25. A main group is 16 characters at most | Jeel | 2026-12-03 |
| No bucket keeps a robot script - antibiotics' goes too, replacing "Antibiotics keeps its robot script" of 2026-11-27: it was a second way of making the same call. Every call is Seri's; with her off a bucket is not called; when she fails, or cannot take an answered call, a goodbye and the lead first in the agents' queue. The script's code is deleted in one commit, so a revert brings it back (B54) | Jeel | 2026-12-02 |
| `EZT_GROUP`, the old checkpoint and the overlap setting go in B55, a deploy after the switch-over, not with it (B25): production's first cycle fills antibiotics' group from `EZT_GROUP`, and the switch-over reads the checkpoint until it finishes. B25 makes `EZT_GROUP` optional | Jeel | 2026-12-03 |
| One switch for a bucket's calls: every call is Seri's, so her own switch and the calls switch meant one thing - joined, on only where both were on (B58) | Jeel | 2026-12-06 |

The queue's order - tier first, then newest, after the promised calls - was decided
while planning this phase but is not bucket work: it is `QUEUE.md`'s decision, built
on its own by B01.

## History

- 2026-12-28 · Seri's next-day calls go whatever a bucket's Calls switch says · F48
- 2026-12-28 · A bucket's Calls switch stops its outgoing calls only: Seri answers calls to us whatever it says · F47
- 2026-12-22 · The first bucket takes callers we do not know; the neutral line only for a hidden number or a list customer · docs audit, Phase 10
- 2026-12-17 · A bucket's calls off stops its leads' calls, not its lists; a list call has no conversation (048); `flows` one active per bucket, `ezt_group` dropped (045); Part 3's plan without the robot's script · audit
- 2026-12-14 · Part 2 moved to its own phase, Phase 9, `CALL-LISTS.md`: the client's purpose changed - a rep asks old customers how they want to be contacted, not a reminder - and its customers are not leads nor its lists buckets. What "Part 2: upload a list and call it" said until then: a superadmin uploads a list of past customers, and the robot calls each with a reminder; the client's answers - the file's columns Customer ID, First Name, Email, Phone, Product; calls only, these customers having no SMS approval, so no texts of any kind; nobody talks, never Seri; a second call or a time to call back; up to 100,000 people. What they meant: each list could be a bucket of its own with a script per list built on the robot script code B54 removed; a second call breaks one robot call per conversation; the app's own texts must never reach a list's people; 100,000 people is twice what the speed check loads, so whether list people are leads or their own table is decided first; reminder calls go to nobody, so their pace is not tied to the people free. The plan then: upload a CSV and name it; a preview; start or save; a Lists page with progress, pause and resume; a list's people not in the queue. Open with the client then: the call's words and keys, the second call's timing and voicemail, calling hours, pace, Customer ID and Email · Jeel, the client's reply
- 2026-12-12 · The cleanup on production - B13, B52, B55 - the gate met; a second bucket waits only on its content · release
- 2026-12-12 · Part 1 on production: deployed, the switch-over finished - 3,711 moved without a text, none taken in, the old checkpoint kept in its record · B46
- 2026-12-12 · `EZT_GROUP`, the old checkpoint and the switch-over's code retired (046), built for the deploy after Phase 8's: the checkpoint row deleted only once every switch-over is finished and `bucket.switched_over` keeps its value · B55
- 2026-12-12 · What moved removed, built for the deploy after Phase 8's (045): the lead's source, createdAt, group and previous lead, `flows.ezt_group`, the old index, the robot-call bridge, the two old settings rows, the script's copy of the call lines; a lead with no arrival given one first; Seri's pack required on every call she took. Built beyond the ticket: every script checked, not only an active one - none is since 040; a lead's group checked by id against its bucket's main group, so a renamed group passes; a lead with no arrival checked too · B13
- 2026-12-12 · Closed's reason required (B52), built for the deploy after Phase 8's · B52
- 2026-12-06 · One switch for a bucket's calls: Seri's own joined into it (044) - on only where both were; a new bucket has two switches, texts and calls · Jeel: "call happen means seri used" · B58
- 2026-12-06 · Every path walked on the test account and the dev number, with a real phone - two buckets, the switch-over, holds, Sold and Wrong number, the switches, each bucket's call, voicemail and missed call, Seri failing, STOP and START; heard as designed, but the list's lag (B56) · B45
- 2026-12-05 · Each person read alone before being taken in: EZ Texting's list lags a minute or more behind a move, and the read after the switch-over texted B45's test phone it had just moved; the switch-over passes over for ten minutes whom it moved · B56
- 2026-12-04 · A bucket's texts and calls switches on Admin > Configuration, beside Seri's: confirmed, recorded by whoever clicked; texts on refused until its EZ Texting group is set, calls on for a bucket with no knowledge pack · B32
- 2026-12-03 · Each bucket's texts switch built (043): off, its group is not read and its first questions not retried or resent; switched on, everyone waiting taken in and texted; antibiotics' on, every other bucket's off; `npm run bucket -- texts` · B26
- 2026-12-03 · Split: what each new bucket needs from the client and how to add a bucket, to `ADD-A-BUCKET.md` - this doc had passed 600 lines (`DOCS.md`, rule 7) · docs split
- 2026-12-03 · The switch-over built: while `buckets.switched_over_at` is empty - antibiotics', on a database with a past (042) - everyone in its group from before moved without a text, 25 a cycle, only a contact newer than the old checkpoint taken in; recorded each cycle and once at the end with the checkpoint's value. `EZT_GROUP` optional; it, the checkpoint and the overlap setting go in B55 (Jeel) · B25
- 2026-12-03 · The two-group read built: each bucket's main group read whole, everyone taken in, texted when owed, then moved to its in-app group; a failed move retried alone; unmoved arrivals of people no longer in the group settled; a new bucket read once its group is set, in place of the poller refusing a second bucket. Not on production until B25 · B24
- 2026-12-03 · The second group named "<main group> - In app" (Jeel), in place of "- Added to app", over EZ Texting's 25 characters. Each bucket's two groups held by id and name (041); antibiotics' main group filled from `EZT_GROUP` by the worker, once; any bucket's set by `npm run bucket -- group`; the in-app group found or created, once; renames followed and gone groups marked every cycle, health degraded for a bucket with no group or a gone one. "How to add a bucket" step 3 written · B21
- 2026-12-02 · The client said yes to two groups per bucket; the switch-over and the same calling hours for every bucket decided by Jeel. The EZ Texting client lists and creates groups and moves a contact - add, then remove - tried on the test account: the remove works, and nothing else on the contact changes. Found: a group name is at most 25 characters, so the name Jeel chose for the second group, "Antibiotics - Added to app", 26, is open again; a move is two of the account's 200 requests a minute · B20

- 2026-12-02 · Every call Seri's: antibiotics' robot script switched off (migration 040) and the script's code removed - no question asked, no answer matched or kept, no script fallback when she fails; she fails or cannot take an answered call, a goodbye and a call back due now (B51); a bucket is called only with Seri on and its pack; the ring no longer names the step said yes to. The tables and past answers kept as the record. Decided by Jeel the same day · B54
- 2026-12-02 · Admin > Configuration one bucket at a time: a Bucket picker with more than one, kept in the address beside the tab; `?bucket=`, refused when not one; each card that is the bucket's names it, the shared ones say so; the first bucket when none is picked. Built beyond the ticket: a bucket with no robot script shows its own call lines in the script's place - what Seri's calls say - and its link text is listed with the texts, as Seri texts it; until now neither showed without a script. The B44 template check's Admin > Configuration refusal now checks it shows the bucket · B31
- 2026-12-02 · "How to add a bucket": the gate, then the content, the migration from `templates/BUCKET-MIGRATION.sql`, its groups (B21), its pack, the tests and the switches - Seri, then calls; the template held to the database by `bucket-template-live-check`; the client's checklist adds the text for an unclear reply and what a missed caller hears. Built differently: Seri's switch before the calls switch, not together - with no script, calls switched on first place nothing, and the calls switch's time is when they begin. Found: a second bucket stops Admin > Configuration as well as the poller until B31 - the tracker's gate now says so; the `bucket` command told of a bucket with no script that none of its leads is called until it has one - since B53 it is called through Seri - and now says so · B44
- 2026-12-02 · The end-to-end script across two buckets, 193 checks: the real poller, then a test bucket with its own flow, lines and pack and no script - a person held for it until picked up, its own question, Seri's call with its pack and its link, its missed-call line and text, her failing with no script, its leads not picked with her off there, and people closed in antibiotics arriving in it. Built differently: the real poller reads one group and refuses with a second bucket until the two-group read (B24, waiting on the client), so the test bucket's contacts go to its step for one contact, `takeInContact`; no groups or moves (B20, B21). B24's e2e step reads them instead · B43
- 2026-12-02 · Seri failing in a bucket with no script: one goodbye line, shared by every bucket, the call ends, and a call back due now, open to everyone, puts the lead first in the queue. Built differently: the goodbye is in `ai/after.ts` beside the script's "Sorry about that.", not `relay-messages.ts` - Twilio says it once her session has ended, in the bucket's voice; the call's result is `callback_booked`, which books the call back in the same transaction. The goodbye's words approved by Jeel the same day · B51
- 2026-12-02 · Seri's health per bucket: a bucket's three fallbacks hold back that bucket, OpenAI down the buckets whose calls go to her; the other buckets' calls go on, and each hold is logged with its bucket. Built differently: Seri's health no longer stops the whole robot - the look leaves only the held buckets out, so the robot's stop reasons lose `openai_down` and `ai_fallbacks`, which name holds now · B41
- 2026-12-02 · Seri's switch per bucket, `buckets.ai_agent_on` (039): a call goes to her only when its own bucket's switch is on; the command names the bucket; the Seri card switches the shown bucket's, refused for one with no pack. Built differently: `settings.ai_agent` is kept for the old code while 039 deploys, as 033 kept its row, and B13 deletes it; built before Seri's first production calls were seen - Jeel, 2026-12-02: she is live, no new leads are arriving for now · B35
- 2026-12-01 · Admin > Leads: a Bucket column and filter with more than one bucket - the newest conversation's, as on the queue - and a person held for a second bucket under Needs review until picked up (`ADMIN-LEADS.md`, "Bucket" and "A person held for a second bucket") - decision 1's Admin > Leads half. Built differently: the held rule comes before Closed and Working, not at a review's place - one an agent held as they arrived and then closed would have read Closed while the queue showed them; the bucket in the page's address is held back from the first request until the page knows the buckets, so one that does not exist never reaches the server. Timed at 50,000 leads: within 2% · B29
- 2026-12-01 · The queue's **Needs review · 2 buckets**: a person held for a second bucket is in the queue on that alone, never past the DNC bar, tagged above Needs review, until a pick-up after the arrival (`TWO_BUCKETS_SQL`; `QUEUE.md`, "Who is in it") - decision 1's queue half, Admin > Leads' being B29. Built differently: the rule is `TWO_BUCKETS_SQL`, as `HELD_SQL` in `lead-state.ts` already means an agent holding the lead; the tag carries no bucket's name - its words name none, and the lead page shows which (B30); a pick-up from before the arrival - an agent holding them as they arrived - does not clear it. Built beyond the ticket: two partial indexes, migration 038 - without them the queue went from 87 ms to 94 at 50,000 leads, with them 89 · B28
- 2026-12-01 · Taking a person in: `takeIn`, one transaction - the lead locked or saved, skipped when already arrived and not moved, the facts in one query, `decideArrival`, then the conversation, arrival and block; the poller's insert replaced, its counts `returned` and `noted`. Built differently: `takeIn` is in `db/take-in.ts`, not `db/arrivals.ts` - `lead-state.ts` imports that, and `takeIn` needs `lead-state.ts`; a stale open conversation is expired when the decision says so (`expireOpen`) rather than always - a held person's is left for the sweep; the review that holds is the newest conversation's. With one bucket nothing changes for anyone: every phone we hold is still skipped · B23
- 2026-12-01 · Who an arrival is: `decideArrival`, pure, the arrival tables' every row and decisions 2, 5 and 6 as unit tests, every branch covered - acted on by B23. Built beyond the ticket: a re-delivery to the bucket a person is already active in - an agent, a callback or a review of this bucket's - is `mid_flow`, not `held`: one bucket, so no "2 buckets" tag and no new "Received". The arrival results' list now in `core/arrivals.ts` · B22
- 2026-12-01 · The lead page shows the person's buckets: badges under the header's phone line and a Buckets row on the timeline page, the current one first, a held one "· held"; the message box's warning names the current bucket. Built differently: only with more than one bucket, as the queue (B27) - the ticket had one badge with one bucket, which every lead page would show alike today; the rule now one for every screen (`namesBuckets`) · B30
- 2026-12-01 · The test sets per pack: a run names its pack and runs its own cases with the shared ones; antibiotics' cases moved to `evals/antibiotics/` and the ones that name nothing of it to `evals/shared/`, each unchanged - all 230 prompts the same byte for byte, and the scores as recorded give or take two cases. Built beyond the ticket: every pack compiled in must have cases of both kinds; the shared speak cases open with the running pack's own introduction · B42
- 2026-12-01 · Each call gets its bucket's pack: the relay is handed every pack and takes the one the call's bucket names - for her brain, the safety check and the record; picked back up, the one the call started with. Built beyond the ticket: a call in a bucket with no pack goes to the script even with her on - before, it reached her with antibiotics' pack; `loadKnowledge()` gone, so no code can take antibiotics' for a call; a test pack, never registered (`pack-fixtures.ts`), used by every test of another pack. Built differently: `answer.ts` changes only whether she takes the call - her greeting holds nothing of a campaign · B40
- 2026-12-01 · Safety lets her say the call's pack's percentage, and no other; the policy's no to the product itself is the pack's objection; every pack must hold the ids the code names (`REQUIRED_IDS`) or the api refuses to start - the policy's own and the labels the understand step defines. Antibiotics' verdicts and decisions the same, 3,591 compared. Built beyond the ticket: a percentage in words read to a hundred - "twelve", "one hundred", and "to thirty percent" as thirty, read until then as no number, so refused · B39
- 2026-12-01 · Speak and understand read the campaign from the call's pack - no brand, offer or product left in their code; every prompt they build the same byte for byte, 2,709 compared; the test sets no worse. Built differently: the grep the ticket names still finds the registry in `knowledge.ts`, safety and the policy (B39) and a comment in the relay (B40) - none in speak or understand · B38
- 2026-12-01 · The campaign in the pack: `campaign.json`, antibiotics' brand, offer and its percentage, introduction, other products, product objection and product types, each copied word for word from Seri's code and held to it by a test - read by no call until B38 and B39. Built differently: no `assistant` field - there is one Seri; the pack's opening line must say "Seri from" its brand. Built beyond the ticket: `product` and a second form of the offer, `offer_brief`, which the understand step and speak's briefs need to be built from the pack word for word · B37
- 2026-11-30 · Seri's knowledge is a pack per bucket, compiled in, every pack checked at start-up and each bucket's key with it (decision 7, built); each call records its pack (migration 037). Built beyond the ticket: Seri is someone to answer only for a bucket with a pack - since B53 a bucket with no script and no pack would have been called with antibiotics' pack. Built differently: "a call she took has its key" is B13's - the code before 037 starts her calls without it while 037 deploys · B36
- 2026-11-30 · A bucket with no robot script is called when Seri is on - every line of her call outside her own words is the bucket's (migration 036: the voice, hold, place-in-line and busy lines), and the dialler, the room and the lock count Seri on as someone to answer (`no_caller`). Built differently: the ring's step and heading come from `transferContext`, so the hold, offer and after routes need no script; a transfer from Seri with no script rings as "said yes" with no step · B53
- 2026-11-30 · A call's stop words and line, voicemail and link text are its bucket's (migration 035), read by the script and by Seri. Built differently: the script's copy is kept for the old code while 035 deploys - B13 drops it; and "Seri on stands for a script", moved into B50 from B34, is a ticket of its own, B53 - her transfer's hold and busy lines, its voice and her backup are the script's too, found while building this · B50
- 2026-11-30 · Each bucket's robot calls switched on and off on their own (migration 034, antibiotics on), read by the dialler and again under the lead's lock; a bucket switched on later has its backlog called after every bucket's new leads. Built differently: Seri on does not yet make a bucket with no script callable - she still reads her stop line and words from it, and a call with none is hung up when answered - so B34 asks for a script in every case, and B50, which moves those lines onto the bucket, lets Seri on stand for it · B34
- 2026-11-30 · The missed-call text and line are the lead's bucket's (migration 033); a number with no lead hears a neutral line. Built differently: the settings row is kept for the code still running while 033 deploys, and deleted by B13, a deploy later - Phase 8 ships in one deploy, so deleting it in 033 would leave a missed call in those minutes untexted · B33
- 2026-11-30 · The queue's Bucket column and filter, each lead's newest conversation's bucket, shown only with more than one bucket (`QUEUE.md`) · B27
- 2026-11-30 · A Closed counts only for the conversation it closed, and Admin > Leads' Working only for work since the newest conversation began - a person back for a new bucket reads as a new lead there (decisions 4 and 5). Built differently: no migration filling in the outcomes the old code saves without a conversation during the deploy - they are read by when they were saved - and the reason required split off to B52, so Phase 8's one deploy needs neither a second migration nor a refused Closed · B19
- 2026-11-30 · Each robot call speaks its own bucket's script: every webhook, the link, a transfer from Seri and her stop line read it through the call's conversation, and a bucket with no script is never called (`no_script`). Migration 032 drops one active script in all · B18
- 2026-11-30 · The robot calls a person once for each conversation, by that conversation's rules - worked, a reply, its call and three `not_placed`, its 30 days - so a new bucket gets its own call (decision 4); migration 031 drops one call per lead. Built beyond the ticket: the look reads the open conversations, not every lead, 1 ms at 50,000 leads from 5 (`AUTO-CALLS.md`, "When a lead is called") · B17
- 2026-11-29 · What a robot call did is read against its own conversation (`STATE-MACHINE.md` rule 2d; `ADMIN-LEADS.md`, the Call column; `TIMELINE.md`): the first bucket's call never stops or shows as the second's. A lead ringing us, a stop said on a call and a missed "yes" stay the person's. Built differently: a robot call names its bucket on the timeline only once the person has been in more than one, as the markers do (B12) · B16
- 2026-11-29 · Each robot call records the conversation it was placed for (030; `AUTO-CALLS.md`, "How a call is placed"), filled in for every one before. Built differently: a trigger gives a call the old code writes without one its lead's newest, so the old code runs on while 030 deploys - B13 drops it; the foreign key is on the conversation and the lead together, so a call cannot name another lead's; a check's robot call goes through `startRobotCall` (`scripts/robot-call.ts`) · B15
- 2026-11-29 · The first-question retry and the resend read the open conversation, not the lead's whole past (`POLLER.md`, "Retrying a failed opener"): a person back for a second bucket is retried and resent as a new lead is. Built differently: two shared fragments, the scoping and the conversation's own arrival; the resend's list of conversations that expired with no first question scoped too; a held arrival, not a started one, is what tells the conversation's own arrival from "Received" · B14
- 2026-11-28 · The timeline shows each arrival and every conversation's markers (`TIMELINE.md`, "System events"). Built differently: a marker names its bucket only once the person has been in more than one - with one, every line would repeat it; an arrival shows its source whatever came of it; a held arrival's "active in" is the bucket of the person's newest conversation before it, as the arrival does not record it · B12
- 2026-11-28 · "Received" and "Source" read from the newest arrival that made the person new (decision 3; `QUEUE.md`, "When a lead was received"), in three forms - a look-up per lead, every lead's at once, a window - each where it is fast, proved to agree; Admin > Leads one statement; two indexes (029). Built differently: a lead whose only arrival is `blocked` reads that arrival, not when its row was made, which would have lost its source; no tie-break on `createdAt` - no two arrivals are dated alike, and a person moved into a second bucket keeps the contact's first one · B11
- 2026-11-28 · Every lead a check or script makes comes with its conversation and arrival, as the poller's (`scripts/seed.ts`, `TESTING.md`), so B11 and B13 change one helper, not every check · B10
- 2026-11-28 · `bucket_arrivals` built (028), one per existing lead, and written by today's poller for each new lead in its transaction; its columns moved to `SCHEMA.md`. Built differently: each backfilled arrival's bucket is its first conversation's flow's - antibiotics for every lead - not named by key, so it cannot disagree with its conversation; and a trigger refuses an arrival whose conversation is another lead's or another bucket's, which the ticket had not asked for (rule 6) · B09
- 2026-11-28 · The code asks for a bucket's active flow, and the one-overall index is gone (027). The poller and Admin > Configuration read "the only bucket" (`onlyBucket`) until each arrival has a bucket (B23) and Admin a picker (B31); with a second bucket the poller stops rather than guess · B08
- 2026-11-28 · `buckets` built, with antibiotics, and every flow and call script in it, one active per bucket beside the one-overall indexes the code still relies on (026). Built differently: the table has a `key`, `antibiotics`, beside its name - a stable name for code, as `flows` and `call_scripts` have; the antibiotics bucket is made by 026 with only the columns read so far, each later column filled in by the migration that adds it, where this doc had said the one migration adding the tables would fill in everything · B07
- 2026-11-28 · Status In progress: B01-B06 are built. "Nothing is built" taken out; the next migration number left to `WORKFLOW.md` - it read 025, which B04 used; the `dispositions` row and Wrap up's Closed say what B04 built - the row had read "required on a new Closed by the route; and `conversation_id`, the bucket it closed. Rows from before stay as they are", and Wrap up's Closed "`closed`, no reason" · review of B01-B06
- 2026-11-28 · Closed asks why, built: the popup and `dispositions.reason`, with each outcome's conversation (B04). The new bucket's use of it is B22 · B04
- 2026-11-27 · New buckets get no robot call script - their calls are Seri's, with a goodbye line and the agents' queue when she fails, and the dialler waiting while OpenAI is down; antibiotics keeps its script. The call lines (voicemail, link, stop) move to `buckets`; B48 dropped, B50 and B51 added · Jeel
- 2026-11-27 · Rewritten to the area template, with a Status line in the fixed words: the two-groups proposal moved from Decisions to Not done as an open question; the queue-order decision handed to `QUEUE.md`; Parts 2 and 3 under Not done; the order of work replaced by the tracker's "The order", and the client's questions linked to its "Waiting on"; "before Part 1 starts" dropped - the tracker lets about forty tickets start before the client answers · D45
- 2026-11-27 · Part 1 split into 49 tickets, B01-B49 (`bucket-tickets/`). A broken knowledge pack now stops the API, as today - it had read "switches off that bucket's Seri only". Decided with Jeel: the tag, "active", "Received", "worked", an old Closed, two buckets in one read, the "- taken" group; and the queue's order (`QUEUE.md`)
- 2026-11-27 · On the test account, a contact joining another group moves neither `createdAt` nor anything else (`EZTEXTING-API.md`); the two-group plan written, and `groupIdsAdd` tried - `groupIdsRemove` not yet. Part 2 put on hold (Jeel)
- 2026-11-25 · Planned: the client's answers - each bucket its own questions, script and Seri answers; one person in several buckets; Part 2's file, calls only, no Seri, a second call, up to 100,000 people
