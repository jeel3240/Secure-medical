# Admin > Leads

Every lead the poller has pulled in, or a call made (`PAY-PER-CALL.md`), whether or not they replied, each with a
status worked out from its conversation and from what agents have done - and the
robot's call beside it, and with more than one bucket, its bucket. Superadmin
only, read-only. This doc owns the statuses,
Closed and Working among them, and the rule for what reopens a closed lead. The
route is `backend/src/api/admin/leads.ts`, the query `backend/src/db/leads.ts`
over `backend/src/db/lead-state.ts`; the screen is
`frontend/src/pages/admin/LeadsPage.tsx`, the Call column's words
`frontend/src/lib/call-results.ts` (brief: `DESIGN-PROMPT.md` section 6g).

## How it works

### Why it is separate from the queue

The agents' queue holds only leads who need a person (`QUEUE.md`, "Who is in
it"), so agents spend their time on people who have given them a reason to.
This page shows everyone, so a superadmin can see leads arriving and where they
drop off, without non-responders burying HOT leads in the agents' view. A lead
partway through the questions is here, under Answering, and usually nowhere
else.

### Status

There is no status column on `leads`. Each row's status is worked out on every
request from the lead's newest conversation and from what agents have recorded
(`STATUS_SQL`, `db/leads.ts`), so it stays true as the state machine and the
agents move things on.

A lead's life, in order:

```
Awaiting reply -> Answering -> Ready -> Working -> Closed
```

with Offers, Not interested, Needs review, Expired and Opted out as the other
ways the SMS part can end.

| Status | Tab | Condition |
|---|---|---|
| `opted_out` | Opted out | A live `dnc_list` row for the phone, or newest conversation `suppressed` |
| `needs_review` | Needs review | Held for a second bucket, nobody has picked them up since, and nobody holds them now ("A person held for a second bucket", below) |
| `closed` | Closed | An agent pressed Closed, and nothing has reopened it since ("Closed", below) |
| `working` | Working | An agent holds it, or has left a trace on it ("Working", below) |
| `needs_review` | Needs review | Conversation `review` |
| `offers` | Offers | The flow ended with the lead asking for special offers only (`end_outcome = 'offers'`). Not Ready: there is no call to make |
| `declined` | Not interested | The lead said No to the first question, then No thanks to the offers and to a rep (`end_outcome = 'declined'`). Nothing to do, and out of the queue. They have not opted out |
| `ready` | Ready | Conversation `completed` - the questions are finished, or the lead asked to hear from a rep - or `called_in`, someone their own call made a lead (`PAY-PER-CALL.md`); and no agent has touched it |
| `expired` | Expired | Conversation `expired` |
| `answering` | Answering | Conversation `open` and at least one question answered (a row in `conversation_answers`) |
| `awaiting_reply` | Awaiting reply | Conversation `open`, nothing answered |

The first match wins, in the order of rule 1. A lead with no conversation yet
has no status (`null`).

**The status follows the conversation, not the message log.** A lead moves to
Answering or Ready because the state machine saved an answer, not because a
message arrived. A reply the flow does not act on - one from a lead with no
conversation - leaves Awaiting reply, which is the honest answer. A lead whose
questions a phone call stopped (`STATE-MACHINE.md` rule 2d) keeps the status and
Step it had - Awaiting reply or Answering, at its question - until it expires,
unless an agent's trace makes it Working; its card says "Stopped at Q1 by a
call".

### A person held for a second bucket

They arrived in a new bucket while active in another - its questions open, an agent
holding them, a callback, or a review (`BUCKETS.md`, "Active in one bucket at a
time") - so nothing was sent for it. They read **Needs review** until an agent
picks them up (B29; `BUCKETS.md`, decision 1): the queue holds them on that alone,
tagged **Needs review · 2 buckets** (`QUEUE.md`, "The tag"), and this page counts
them under its Needs review tab. One rule for both, `TWO_BUCKETS_SQL`
(`db/lead-state.ts`, B28): a `held` arrival with no pick-up (`lead.picked_up`)
after it.

**Above Closed and Working, below Opted out.** The arrival is newer than any Closed
or work: those were the first bucket's, and nobody has taken the second on. So an
agent who held them as they arrived and then closed the first bucket leaves them
Needs review, not Closed, and one who noted them and let go leaves them Needs
review, not Working - where the queue has them too. **Someone holding them now
reads Working**, as the queue says Working – name (`HELD_SQL`, an active agent).
After a pick-up they read what they would have read anyway - picked up and let go
untouched, Answering again. A number on the DNC list reads Opted out, held or not.
Their bucket is still their newest conversation's: held, they have no conversation
in the new one ("Bucket", below).

**A lead who sent STOP and later START still reads Opted out.** The block itself
is lifted - `dnc_list` has it released, and the lead can be texted and called -
but the conversation STOP ended stays `suppressed`, and this page reads that as
Opted out. The queue has it right: Inbound reply, for a person. Left as it is
(Decisions); if it is ever changed, it is the first line of `STATUS_SQL`:
`opted_out` would need a live block.

### Closed

An agent presses **Closed** in Wrap up (`AGENT-WORKSPACE.md`, "Dispositions").
The lead is closed while its newest disposition is `closed` - or `sold`,
`not_interested` or `wrong_number`, the retired values that meant the same
(`CLOSING_DISPOSITIONS`, `core/dispositions.ts`), so a lead closed under the old
list still reads Closed - and nothing has reopened it. `dnc` is not a closing
outcome: it blocks the number, which is Opted out.

**A Closed is the conversation's it was saved against** (B19; `BUCKETS.md`,
decisions 4 and 5). It counts only while that conversation is still the lead's
newest: a person back for a new bucket is a new lead there, and reads by the new
conversation - Awaiting reply, Answering, Ready - not Closed. A new bucket starts
only after Sold, Not interested or no reason (B22); a wrong number starts none, so
it stays closed. An outcome saved without its conversation - on a lead with none,
or by the old code in the minutes of the deploy that brings 025 - is read as the
newest conversation begun at or before it, 025's own rule, so no row needs filling
in afterwards.

**Four more things reopen a closed lead** - `CLOSED_SQL`, `db/lead-state.ts`, the
one definition the queue, this page and the lead card share:

| What | The lead | Closed again when |
|---|---|---|
| The lead texts us | Working, and back in the queue as an Inbound reply (`QUEUE.md`) | The reply is read - nobody presses Closed twice - unless an agent has picked it up |
| An agent picks it up again | Working: whoever holds a lead is working it | The holder saves an outcome, which releases it |
| The lead rings us and nobody answers | Working, and in the queue as a Missed call, until someone gets back to them - a call, a text, answering when they ring again, or a new outcome (`INCOMING-CALLS.md`, "A missed call") | Someone gets back to them |
| An agent books a callback after closing | Working - "actually, call me Friday" is not finished | The callback is done |

A callback booked before closing is marked done by the close itself, and Wrap
up does not allow one in the same Save (`AGENT-WORKSPACE.md`, "Closing a lead").

### Working

**It starts at the first trace an agent leaves** in the lead's newest conversation
(`WORKED_IN_NEWEST_CONVERSATION_SQL`, B19) - usually picking the lead - and lasts
until an agent closes it, across every call, voicemail and callback in between.
Those details are the timeline's, not the status's. Work from an earlier
conversation does not count: a person back for a new bucket reads by the new one,
as a new lead. A lead with no conversation counts any trace. A trace is any of:

- an active agent holding the lead;
- a note, a disposition, or an SMS of their own (`sent_by` set);
- a callback - booked by a person, or booked by the system for the agent a
  missed call rang;
- a call an agent placed, or answered - a robot call's transfer a person took
  included.

**Not a trace:**

- picking a lead and putting it back untouched - releasing clears `assigned_to`
  and `assigned_at`, so nothing happened to it and it reads Ready again;
- a claim by a deactivated agent - the queue ignores it too;
- our own automated messages;
- an incoming call nobody answered, taken by itself;
- an automated call nobody took (`AUTO-CALLS.md`);
- a call back Seri booked, even once an agent has taken it - picking the lead up
  is the trace (`CALLBACKS.md`).

Once a person is on a lead, that someone is handling it matters more than what
the conversation says: a needs-review lead an agent has noted, or an expired lead
that texted back and was picked, reads Working.

### Step

The question the lead is on now, which the state machine moves on after each
valid answer; **Done** once the questions are finished; a hyphen for an
opted-out conversation - blocked on arrival, or ended by STOP, a DNC outcome, or
a stop said on the automated call.

| Lead | Status · Step |
|---|---|
| Question 1 sent, no reply | Awaiting reply · Q1 |
| Answered Q1, being asked Q2 | Answering · Q2 |
| Finished the questions | Ready · Done |
| Answered Q1, then silent 7 days | Expired · Q2 - where they dropped off |
| Two unclear replies to Q1 | Needs review · Q1 |
| Said No to Q1, then silent on the offers question | Expired · Q1-a |
| Made a lead by their own call - never asked anything (`called_in`) | Ready · - |

A question is named by its own key: "Q2" on the main line, "Q1-a" for a
sub-question, named after its parent (`core/questions.ts`; `FLOWS.md`, "Naming a
question"). The API's `step` is that text - `"Q2"`, `"Q1-a"` - or `"done"`, or
null; never worked out from the position, which is an order, not a number to
print. It is read from `conversations.current_question_id`, or for a row that
names none, the flow's question at that position (`stepLabel`).

### Call

Since F26 a lead's newest automated call may be Seri's next-day call
(`AUTO-CALLS.md`, "The next-day call"): it names the lead's newest conversation, so
the column shows its result once placed - Hung up, No answer, Callback booked - as
for her own calls.

A lead is on two tracks at once: the texts, which the status and Step follow,
and the automated call (`AUTO-CALLS.md`). So the call is a column of its own,
not a status or a tab - a lead can be **Awaiting reply** and **Voicemail left**
at the same time, and both are true.

| Call | Means |
|---|---|
| - | The robot has not called the lead |
| Calling now | Its call is going: ringing, talking with Seri, putting a "yes" through, or on hold |
| Said yes · taken | Said yes, and a person took the transfer - the lead reads Working |
| Said yes · nobody took it | Said yes, and nobody took it - first in the agents' queue as Wants a call until someone gets back to them |
| Callback booked | The lead picked a time with Seri for a person to call them - or her call dropped, or she could not take it, and one was booked for now (B51, B54) - the callback is on the lead's page (`CALLBACKS.md`). Her booking alone does not make the lead Working |
| Link sent | Wanted to look for themselves: the link was texted |
| Not interested | Seri's goodbye, whatever her reason - on a past call of the robot's script, said no twice |
| Voicemail left | A machine answered; the message was left after its beep |
| No response | Silent after Seri's "are you still there?" - on the robot's script, not understood twice |
| Hung up | Picked up, and hung up before the call had a result |
| No answer | No person picked up - no answer, busy, a fax, or Twilio refused the lead's number |
| Opted out | Said stop, or pressed 9 - the number is blocked, so the status reads Opted out too |
| No result | No result an hour after the call was placed: its end never reached us (below) |

The words are the timeline's, capitalised - one list, `lib/call-results.ts`, for
both screens. "Said yes · taken" here; the timeline names who took it and how
long they talked (`TIMELINE.md`).

**Worked out, never stored**, like the status: `robotCallSql` in `db/leads.ts`
(the calls it may be, `CALL_COLUMN_CALLS`; its words, `CALL_WORD`) reads the
automated call placed for the lead's newest conversation
(`calls.conversation_id`, B16) - one per conversation
(`calls_one_automated_per_conversation`), the newest should a second try ever be
allowed - and gives `calls.script_result`. A person back for a second bucket reads
Not called until the robot calls them for it, then that call's result (B17): the
first bucket's call is not theirs now, and the filter follows the same rule. Every call that ends has one: set when Seri's part ends,
by `settleAutomatedCall` at the call's end if it never did, or `unanswered` when
Twilio refused the lead's number. A call Twilio never placed for our own
account's reasons, or never confirmed (`not_placed`, `AUTO-CALLS.md`, "When
Twilio refuses"), is not the conversation's call and is left out: with only those,
the lead reads Not called. One with no result is still going, unless its end never
reached us; no robot call lasts long - the hold line's own safety stop is 10
minutes - so an hour on it reads **No result**, never "Calling now" for ever. An
agent's own call is never the robot's.

**The filter** - "All calls" by default, then "Not called", then each value
above in the order a call goes. `?call=` takes `none` or a value - `calling`,
`transferred`, `transfer_missed`, `callback_booked`, `link_sent`,
`not_interested`, `voicemail_left`, `no_response`, `hung_up`, `unanswered`,
`opted_out`, `unknown` - and anything else is refused with 400 `invalid_call`.
It narrows the tab counts as Source and Received do, so with "Voicemail left"
chosen the tabs say how many of those leads are Awaiting reply, Working and so
on. Where automated calls are off, every row reads "-" and the filter finds
nothing but "Not called".

### Bucket

**The lead's bucket is its newest conversation's**, by its flow (B29) - the queue's
rule (B27), so the two screens put a person in the same bucket. A person back for a
second bucket reads the second; one held for it reads the first - held, they have
no conversation in the new one - and their lead page shows both, the held one
marked (B30). A lead with no conversation has none: "-", and under no bucket's
filter.

**The column and the filter appear only with more than one bucket**
(`namesBuckets`, `frontend/src/lib/buckets.ts`, the queue's and the lead page's
rule): with one, every row would say the same, and the page stays as it was. The
column is after Lead, the bucket's name; the filter is after Source - "All buckets",
then every bucket in the order made, by name. `?bucket=` takes keys, in any case,
several separated by commas, each checked against the `buckets` table - buckets are
rows, not a list in the code - and an unknown one is refused with 400
`invalid_bucket` (`parseBuckets`, `api/filters.ts`, shared with the queue). Like
every filter but the status, it narrows the tab counts.

### Filters

`GET /api/admin/leads?status=&source=&bucket=&since=&call=&q=&page=`

| Parameter | Takes | Refused with |
|---|---|---|
| `status` | One of the ten statuses; absent, empty or `all` is every status | 400 `invalid_status` |
| `source` | A comma-separated list of any values, each matched exactly - `all` included | 400 `invalid_list` only for a value that is not text |
| `bucket` | A comma-separated list of bucket keys, in any case ("Bucket", above); absent or empty is every lead | 400 `invalid_bucket`, naming the buckets there are |
| `since` | `1h`, `24h`, `7d`, `30d`; absent, empty or `all` is no limit | 400 `invalid_since` |
| `call` | `none` or a Call value ("Call", above); absent or empty is every lead. `call=all` is refused | 400 `invalid_call` |
| `q` | Name, or phone in any punctuation | 400 `invalid_q` when given twice |
| `page` | A whole number from 1 to 100,000 (`parsePage`); absent is 1 | 400 `invalid_page` |

An unknown value is refused and the query never runs, so a typo in a filter
shows as an error, not as the wrong list. Every filter but the bucket is checked
before anything is read; the bucket, against the buckets the route reads. `since`,
`source`, `bucket` and `q` go through the same parsers as the queue
(`api/filters.ts`).

Search matches name, or phone with punctuation stripped, so `(602) 555-0147`
finds `+16025550147`. What is typed is escaped before it reaches `LIKE`
(`leadSearchSql`, `db/sql.ts`), so a `%` or `_` is that character, not a
wildcard.

### The response

The types are `AdminLeadPage`, `AdminLeadRow` and `AdminLeadBucket` in
`db/leads.ts`, copied in `frontend/src/api/leads.ts`.

| Field | |
|---|---|
| `leads` | The page's rows, newest arrival first. Each: `id`, `phone` (E.164), `firstName`, `lastName`, `source`, `receivedAt` - "Received" and its arrival's source, as the queue has them (`QUEUE.md`, "When a lead was received"); `status` (one of the tabs - null when none applies, a lead with no conversation yet); `step` ("Q2", "Q1-a", `done`, or null when opted out); `score`, `tier`; `lastActivityAt` and `lastActivityDirection` (`inbound`, `outbound`) - the newest text either way, a send EZ Texting refused left out; `call`, the robot's call, null when it has not called; `bucket`, `{ key, name }` of its newest conversation's bucket, null when it has none |
| `counts` | One number per status tab, and `all`. They ignore `status` and honour every other filter, so each tab shows what it would hold |
| `total` | The rows the current tab holds - `counts[status]`, or `counts.all` |
| `page`, `pageSize` | The page shown and its size: 50 rows, which the route does not let the request change |
| `sources` | Every source a lead shows, for the Source filter - not only this page's: each lead's "Received" arrival's (`listLeadSources`), so every choice finds the leads it names |
| `buckets` | Every bucket, `{ key, name }`, in the order made (`listLeadBuckets`, B29) - not only those a lead is in, so the column does not come and go as the list changes. The screen names buckets only when there is more than one |
| `poll` | `at`, when the worker last read EZ Texting, and `intervalSeconds`, its interval - the "Synced with EZ Texting" line ("The page", below) |

**Score and tier are the running values**, returned at every stage. Scoring
starts at the first reply, so a lead partway through has a real score - 10 for
responding, 30 once question 1 is answered Yes (still 10 after No) - and a tier
that follows it: a superadmin watching the flow sees a lead gather points. A
score of 0 returns null rather than `0`, so the column reads "-": zero means no
reply yet, and printing it reads as a judgement rather than an absence.

### The SQL

`listAdminLeads` is one statement, which looks at each lead once (B11):

- **`s`** - every lead under the filters but the status, with its status, its
  "Received" and its source, every lead's at once (`RECEIVED_JOIN`);
  `MATERIALIZED`, so neither use works them out again.
- **`grouped`** - `s` counted by status: the tabs, which ignore the status filter
  so switching tabs does not change the numbers beside them, and the total.
- **`page`** - the rows taken from `s` - the status, the order, the limit - and only
  then each of its fifty rows' name, conversation, last message, question, the
  robot's call and its bucket.

The bucket filter, in `s`, is the newest conversation's flow among the buckets'
flows - a handful, looked up once - not each lead's bucket looked up.

The newest conversation and the last message are lateral joins, so the result
stays one row per lead however much history accumulates. `grouped` is one row and
the page hangs off it, so an empty page still returns the counts.

### How fast it is

A lead's status is worked out, not stored, so the page's cost grows with every
lead ever received - as the queue's does (`QUEUE.md`, "How fast it is", where the
index and the `jit` setting are). With 50,000 leads (`npm run speed`) the first
page reads in about 92 ms, one status tab about 91 ms and a late page about
96 ms; filtering on one call result about 17 ms, and Not called about 100; one
bucket as long as the first page when every lead is in it, and a third of that
when none is. History has each measurement. What keeps it there, besides the
queue's fixes:

- one statement - the counts and the page from one pass over the leads, so a
  filter is worked out once, and the total is read from the tab counts;
- the counts look up no message;
- the page takes its rows first and then looks up fifty rows' details - the Call
  column is one of those, so it costs nothing on an ordinary page;
- every lead's "Received" in one pass over the arrivals, in their index's order
  (`RECEIVED_JOIN`, `bucket_arrivals_received_idx`): 11 ms at 50,000 leads, against
  21 for a look-up each;
- **Closed is compared with the newest conversation already joined**, not looked
  up again (B19);
- **Working is worked ever when that is the same thing** (B19): a conversation begun
  no later than its lead's row - every lead's one conversation, written with it -
  precedes everything anyone did to the lead, so each kind of trace is looked
  through once for every lead; only a person whose newest conversation began
  after their row is looked up from when it began.

**What Closed and Working per conversation cost** (B19). Looked up for every lead -
Closed's conversation, and each trace's time - they took the first page from 92 ms
to 140 and the queue from 83 to 99. Comparing Closed with the joined conversation
brought the queue back; checking each trace against its lead's conversations, once,
brought the first page to 103 but a name search from 11 to 28; worked ever for a
lead whose conversation began with its row brought every reading to within 3%.
- "has this lead answered anything?" is one look-up for that conversation, not a
  read of every answer ever given;
- **a call result is found from the calls, not from each lead** (`callFilterSql`,
  B16): the robot's calls with that result whose conversation is their lead's
  newest - a few thousand rows - and the leads among them. Not called has no call
  to look through, so it is one look-up per lead.
- **a list customer's robot calls are skipped before the join**
  (`conversation_id IS NOT NULL` in `CALL_COLUMN_CALLS`): the index the filter
  reads holds every robot call placed, a list's too, and the join that drops them
  cannot tell the planner so. With a list of 100,000 customers' 84,000 calls
  beside 50,000 leads, Seri's call backs took 16 ms and one call result 25 where
  they had taken 10 and 21; said in the query, 11 and 20 (C26).

**Not called with a DNC list** (found timing C26, not changed). With a few hundred
numbers on the DNC list, Not called reads in about 290 ms at 50,000 leads: the
planner expects few leads to have no call, and joins the DNC list by reading all of
it for each of the 35,000 that do not. The speed check's database had held none,
which is why "about 100" stood. Under any page's budget; a later ticket if it
grows.

**What held people and the bucket cost** (B29). Nothing measurable. Whether a
person is held is worked out once per statement - the held arrivals and their
pick-ups read through migration 038's two small indexes (`QUEUE.md`, "How fast it
is"), not looked up for each lead - and the row's bucket is one of the page's fifty
look-ups. Timed at 50,000 leads with one person in a hundred held, dev and the
branch in turn on one database, four rounds each, on a busy machine: the first page
97.1 and 98.1 ms, one status 95.5 and 96.4, a late page 101.2 and 102.9, a name
search 12.0 and 12.3, one call result 19.5 and 20.2, Needs review 96.2 and 95.8.

**What the Call column per conversation cost** (B16). Held to the newest
conversation, the look-up per lead took one call result from 35 ms to 60 when it
read the conversation joined beside the lead - every lead's newest conversation
found before the filter could drop any - and to 47 when it found the lead's call
first and checked its conversation. Looking through the calls once takes it to 17,
and Seri's call backs from 31 to 9; Not called stays at about 100.

**What "Received" from the arrivals cost** (B11). It was `ezt_added_at`, and
`idx_leads_received` (013) ordered the leads by it, so an unfiltered page read only
its own fifty. No index on the lead row can order by an arrival, so every page now
sorts every lead under its filters: the first page is about 10% slower. One status,
a late page and a search got faster - the filter is no longer worked out twice.

### The page

One card holds the status switcher (with each tab's count), then the search and
filters - Source, Bucket (with more than one bucket), Call, Received - then the
table, under the same grey header
band as the queue, and built from the queue's own parts - `StatusIcon`,
`LiveStatus`, `LeadStatus`, `TierSignal` - so the two cannot drift
(`FRONTEND-STYLE.md`):

- **The status tabs** are the shared segmented switcher in its `dense` variant: an
  option never wraps, and a row wider than its card - a narrow screen, or counts in
  the thousands - scrolls sideways inside the card, never the page
  (`FRONTEND-STYLE.md`, "The segmented control").

- **Columns:** Tier, Lead (the phone under the name), Bucket (with more than one
  bucket, "Bucket", above), Status, Step, Call, Score, Source, Received, Last
  activity.
- **Tier** as signal bars and the word (`TierSignal`); **Score** a plain bold
  number, right-aligned; **Status** an icon and the words (`LeadStatus`, on the
  queue's `StatusIcon` set). An opted-out row has its status in red; the row
  itself is plain.
- **The status icons follow a lead's life** - a clock, a chat bubble, then an empty,
  a half-filled and a ticked circle (`FRONTEND-STYLE.md`, "Status icons"). Closed,
  Expired, Offers and Not interested are muted: nothing is left to do on those
  leads.
- **A row opens the lead's timeline**, read-only; the lead's name is a link to it,
  so a row opens from the keyboard.
- **The header** says "Live · updated just now", as the queue does
  (`LiveStatus`).

**It refreshes every 5 seconds**, in place rather than behind a spinner, so the
table does not blank out; a switch of tab, filter, page or search keeps the old
rows on screen, faded and unclickable, until the new ones land (`FRONTEND.md`,
"The polling hook"). Rows new since the previous fetch get a 600 ms highlight - but not on the
first load, when everything is new and the whole table would flash, and not on
the first load of another view: a tab, a filter, a page or a search is another
list, not new rows.

**The EZ Texting sync line.** Under "Live · updated just now" sits "Synced with
EZ Texting 1m ago": the last time the worker read EZ Texting for new leads - the
`ezt_last_read_at` row the poller writes on every poll that read the account
(`LAST_READ_AT_SQL`, `db/poll-state.ts`; `POLLER.md`, "A cycle").
The interval is read as the worker reads it (`pollIntervalSeconds`,
`db/sql.ts`): 30 seconds unless the setting is above 0. After three poll
intervals without a poll - the spec's signal that the worker has stopped - it
turns amber and reads "Last synced with EZ Texting 2h ago - check the worker"
("Not synced with EZ Texting yet - check the worker" when there has been no
poll). Hovering shows the exact time. `components/SyncStatus.tsx`.

**The view is in the address** (`frontend/src/lib/leads-view.ts`): the tab, the
source, the bucket, the call, the time window, the search and the page number are
read from the page's address and written back to it -
`/admin/leads?status=answering&page=2`.

- Back from a lead's timeline returns to the same tab, filters, search and page.
- A default is left out, so the plain page is `/admin/leads`.
- Changing the view replaces the address rather than adding to the history, so
  Back from the list leaves it instead of stepping through every tab clicked.
- Anything unrecognised in the address reads as its default and never reaches the
  server - except the source, which is passed as it is.
- **The bucket is checked against the buckets the server lists** (B29), which the
  page learns only from its answer. So a bucket in the address is held back from
  the first request; that answer is used only to learn the buckets and is not
  shown - the spinner stays - and the bucket's own list follows. An address
  without one costs nothing extra; one with a bucket that does not exist reads as
  every bucket.
- The Leads link in the side menu opens the plain page, on All.

The DNC list keeps its view in the address the same way (`ADMIN.md`, "DNC
list"); the queue and My Callbacks keep theirs in memory and start over.

## Rules

1. **The first status that applies wins, in this order:**
   1. `opted_out` - a blocked number wins over everything, checked against
      `dnc_list` as well as the conversation, because a phone can reach that list
      without ever holding one. A lead closed and then blocked reads Opted out.
   2. `needs_review` for a person held for a second bucket nobody has picked up
      since, unless someone holds them now - before Closed and Working, which were
      the first bucket's: the arrival is newer (B29).
   3. `closed` - before Working, because a closed lead has always been worked.
   4. `working` - before every SMS status: once a person is on a lead, that
      someone is handling it matters more than what the conversation says.
   5. The conversation: `needs_review`, `offers`, `declined`, `ready`,
      `expired`, then an open one split on whether any question has been
      answered - `answering`, else `awaiting_reply`.
2. **Nothing is stored.** The status, the Step and the Call column are worked
   out on every request.
3. **Closed, Worked and held are defined once**, `CLOSED_SQL`,
   `WORKED_IN_NEWEST_CONVERSATION_SQL` and `TWO_BUCKETS_SQL` in
   `db/lead-state.ts`, and the queue uses the same Closed and held - so a lead
   Closed here is never in the queue for a scored reason, a held one is in it
   while it reads Needs review here, and the two screens cannot disagree. The traces are `workedSinceSql`'s, which the
   robot counts from when the conversation began too (`AUTO-CALLS.md`, "When a lead
   is called").
4. **A lead someone holds is never closed.** `CLOSED_SQL` excludes a lead with an
   active holder; saving an outcome releases it, and it reads Closed again.
5. **A closed lead is reopened only by the four things in "Closed"** - a text, a
   pick-up, an unreturned missed call, or a callback booked after closing.
6. **Only the newest conversation counts**, as on the queue - for the status and
   the bucket. A held arrival is not a conversation: it is read beside it.
7. **A bad filter is refused with a 400**, never read as no filter.

## Data

Reads `leads`, the newest row of `conversations`, `conversation_answers`,
`bucket_arrivals`, `flows`, `buckets`, `flow_questions`, `dnc_list`, `dispositions`, `notes`, `callbacks`, `calls`,
`messages`, `users`, the `lead.picked_up` records of `activity_log`, and the `ezt_last_read_at` and
`poll_interval_seconds` rows of `settings`; writes nothing - `SCHEMA.md`.

## Code

| File | What it does |
|---|---|
| `backend/src/api/admin/leads.ts` | `GET /api/admin/leads`, superadmin only: `parseStatus`, `parseCall`, and the shared parsers; adds `sources`, `buckets` and `poll` |
| `backend/src/api/filters.ts` | The parsers shared with the queue - `parseBuckets` among them (B29) |
| `backend/src/db/leads.ts` | `STATUS_SQL`, `robotCallSql`, `CALL_COLUMN_CALLS`, `CALL_WORD`, `callFilterSql`, `listAdminLeads`, `stepLabel`, `listLeadSources`, `listLeadBuckets`, `lastPollAt` |
| `backend/src/db/lead-state.ts` | `CLOSED_SQL`, `WORKED_IN_NEWEST_CONVERSATION_SQL` (`workedSinceSql`'s traces), `HELD_SQL`, `TWO_BUCKETS_SQL`, `MISSED_CALL_SQL`, `isNewestConversationSql` - shared with the queue and the lead card; "Received" - `RECEIVED_JOIN` with `JOINED_RECEIVED_SQL` and `JOINED_SOURCE_SQL`, and `receivedSinceSql` (`QUEUE.md`, "When a lead was received") |
| `backend/src/core/questions.ts` | `questionShort`: "Q2", "Q1-a" |
| `frontend/src/pages/admin/LeadsPage.tsx` | The page; the Source column and select in words (`sourceLabel`, `frontend/src/lib/source.ts`) |
| `frontend/src/lib/leads-view.ts` | The view in the address: `readLeadsView`, `writeLeadsView` |
| `frontend/src/lib/buckets.ts` | `namesBuckets`: buckets named only with more than one |
| `frontend/src/lib/call-results.ts` | The Call column's words, shared with the timeline |
| `frontend/src/components/LeadStatus.tsx`, `frontend/src/components/SyncStatus.tsx` | A status's icon and words; the EZ Texting sync line |

## Tests

| What | Where |
|---|---|
| Every SMS status, each kind of agent trace on its own, Closed and a lead closed under a retired value, reopening by a later callback or a text, the tab counts; the Call column - each result, two tracks at once, a "yes" taken reading Working, Calling now and No result by the call's age, a lead never called and an agent's own call reading nothing, the filter alone, with a tab and with the counts, and Not called; a call back Seri booked - Callback booked, not Working, and its filter; the newest conversation's call - a second conversation not called yet reading Not called and under its filter, not the first's voicemail; one called in its newest, its result (B16); one called in both, the second call's result and under its filter, under neither Not called nor the first's (B17); closed, then back for a new conversation - Awaiting reply, off the Closed tab, Working once worked in it, Closed once closed in it; the old code's outcome with no conversation, closed until a conversation begins after it; a lead with no conversation closed, and worked (B19); each row of the Step table; "Synced" - the last-read row, and the old checkpoint never read (B55) | `scripts/admin-leads-live-check.ts` |
| "Received" and "Source": someone back for a new arrival listed as new, with its new source; a mid-flow re-delivery not; no arrival, when its row was made; blocked when it arrived, that arrival's; the list newest first; the source filter and the dropdown by the newest arrival, nothing left over from an older one or a re-delivery; the window, and the tab counts under it | `scripts/admin-leads-live-check.ts`, "\"Received\" and \"Source\" from the newest arrival (B11)" |
| Buckets and held people: each lead's bucket with its name - a person back for a second, that one; in one alone, it; none for no conversation; the filter, the tab counts under it, with a status, both buckets at once, the list in the order made; held, each taken in by the poller's own `takeIn` - partway, Needs review under its current bucket, on the tab and counted there, under that bucket's filter, Working once picked up, Answering once let go; held while an agent held them - Working, then Needs review once that agent closed the first bucket, as the queue tags them, Closed once picked up and closed again; noted and let go, then held - Needs review over Working, Working again after a pick-up; a deactivated agent's claim - still Needs review; then on the DNC list - Opted out | `scripts/admin-leads-live-check.ts`, "buckets, and a person held for a second bucket (B29)" |
| A missed call reopening a closed lead, and an outcome settling it | `scripts/calls-live-check.ts` |
| A lead someone holds is never closed | `scripts/dispositions-live-check.ts` |
| The route: superadmin only, each filter refused with its 400; the bucket - none when absent or empty, several in any case, an unknown one refused naming the buckets there are, every bucket returned, and nothing read before the other filters are checked | `api/__tests__/admin-leads.test.ts` |
| The view read from and written to the address: the round trip, defaults left out, anything unrecognised read as the default - the Call filter and the bucket included; a bucket kept as written while the buckets are not known | `lib/leads-view.test.ts` |
| The page with buckets: none named with one bucket; with two, the column after Lead - a hyphen for none - and the filter; choosing one asks for it and keeps it in the address; one in the address held back until the buckets are known, then asked for, the first answer never shown; one that is not a bucket never sent | `pages/admin/LeadsPage.test.tsx` |
| The request: buckets as one comma-separated list, none sent when none asked for | `api/leads.test.ts` |
| The robot's call in words: the Call column's, the timeline's capitalised, and the Call filter's choices | `lib/call-results.test.ts` |
| The EZ Texting sync line, quiet and amber | `components/SyncStatus.test.tsx` |
| Speed with 50,000 leads | `npm run speed` - `backend/scripts/speed-check.ts` |

## Not done

- **The Source filter is single-select.** The brief asks for multi-select; the
  API already takes a comma-separated list. The Bucket filter likewise (B29), as on
  the queue.
- **A held person is listed under their first bucket.** The row and the filter
  read the newest conversation, and held they have none in the new one; which
  bucket they are held for is on their lead page (B30), not in the list.
- **Source reads `API` for every production lead from EZ Texting.** It is how the
  contact was added to EZ Texting (`SCHEMA.md`, `bucket_arrivals`), not which partner
  sent it, so it tells those leads apart not at all - the queue's Source filter
  likewise (`QUEUE.md`). Open: keep the column, or find the partner elsewhere. A lead
  its own call made reads "Called in", the one source that says something
  (`PAY-PER-CALL.md`); the column and the select show each in words (`sourceLabel`,
  `frontend/src/lib/source.ts`), the select asking by the raw value.
- **Polling, not push.** Five seconds is often enough at 50-100 leads a day; if
  the screens ever move to a push, this page follows (`FRONTEND.md`, "The polling
  hook").
- **A lead who sent STOP, then START, reads Opted out** - by decision.
- **Status is worked out, not stored**, so the read grows with every lead ("How
  fast it is").

## Decisions

| Decision | By | Date |
|---|---|---|
| A status for a lead's whole life, not just its texts: Awaiting reply -> Answering -> Ready -> Working -> Closed, worked out from what agents have recorded, nothing stored | Jeel | 2026-09-28 |
| `in_progress` (In progress) renamed `answering` (Answering) - the queue's "In progress – name" meant an agent holding the lead; `completed` (Completed) renamed `ready` (Ready) - "Completed" read as finished when the calling had not started, and "Ready to call" read as an instruction | Jeel | 2026-09-28 |
| A lead an agent picks up again is Working, not Closed: a lead someone holds is never closed | Jeel | 2026-09-29 |
| Step is the question the lead is on now, not the highest answered | Jeel | 2026-09-29 |
| A lead who sent STOP, then START, keeps reading Opted out - seen on the real-phone walk, left as it is | Jeel | 2026-10-06 |
| The page redesigned to match the queue: one card, the queue's switcher and parts | Jeel | 2026-09-28 |
| The EZ Texting sync line, "Synced with EZ Texting 1m ago", in place of the yellow "No new leads pulled since ... - check the worker" box | Jeel | 2026-09-28 |
| A person held for a second bucket counts under Needs review, until an agent picks them up (`BUCKETS.md`, decision 1) | Jeel | 2026-11-27 |

## History

- 2026-12-27 · The Call column can show a next-day call's result · F26
- 2026-12-22 · Leads a call made; their Step, "Ready · -"; Source in words, "Called in" the one that tells leads apart · docs audit, Phase 10
- 2026-12-22 · Source "Called in" for a lead its own call made, where "Pay per call" was · E08
- 2026-12-22 · The Source column and select say a source in words - "Pay per call", "Web interface" - as the lead's header does (`frontend/src/lib/source.ts`); the select and the address keep the raw value · E05
- 2026-12-22 · A `called_in` conversation reads Ready until an agent touches it, with no Step · E02
- 2026-12-17 · "Synced" reads the last-read row alone - the checkpoint fallback gone since B55, here and in its test row · audit
- 2026-12-16 · A call result's filter skips list customers' robot calls before its join: with 100,000 list customers beside 50,000 leads, Seri's call backs 16.2 ms and one call result 25.1 before, 10.8 and 20.0 after (two rounds each, the same database) - 10.2 and 20.8 with no list. Not called found at about 290 ms once the DNC list holds a few hundred numbers - the plan, not the lists; written down, not changed · C26
- 2026-12-12 · "Synced" reads `ezt_last_read_at` alone - the old checkpoint's time no longer its fallback · B55
- 2026-12-02 · The Call column's words for Seri's calls: Link sent, Not interested, No response and Hung up said what the robot's script did - "said no, then yes to the link", "said no twice", "not understood twice, or silence", "hung up before the script ended" - and Callback booked is booked for now in every bucket · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · Callback booked also when Seri's call dropped in a bucket with no script and a call back was booked for now · B51
- 2026-12-01 · Buckets: a Bucket column and filter with more than one bucket - the newest conversation's, as on the queue - `?bucket=` checked against the table, and a bucket in the address held back until the page knows the buckets; a person held for a second bucket reads Needs review until picked up, above Closed and Working - the ticket put it at a review's place, which would have read Closed for one the queue shows. Timed at 50,000 leads, dev and the branch in turn on one database: within 2% throughout ("How fast it is"). The response's types were said to be copied in `frontend/src/api/admin.ts`; they are in `api/leads.ts` · decision 1 · B29
- 2026-11-30 · Closed and Working read the lead's newest conversation: a Closed counts while the conversation it was saved against is the newest, one saved without it by when it was saved; Working counts work since the newest conversation began. Timed at 50,000 leads, dev and the branch on the same database: the first page 90.3 and 91.5 ms, one status 90.3 and 91.0, a late page 93.7 and 96.0, a name search 11.2 and 11.4, one call result 16.8 and 17.1, the queue 83.2 and 83.1. The first version took the first page to 140 and the queue to 99 (`ADMIN-LEADS.md`, "How fast it is") · a person sold in one bucket read Closed in the next · B19
- 2026-11-30 · A person called in both conversations reads the second call's result - possible once one call per lead went (B17); the newest-conversation rule shared with the dialler (`isNewestConversationSql`). Timed at 50,000 leads, dev and the branch on the same database: one call result 17.5 and 17.0 ms, Seri's call backs 9.6 and 9.6 · B17
- 2026-11-29 · The Call column and its filter read the newest conversation's robot call, not the lead's newest whatever its conversation; a call result filtered from the calls, not each lead. Timed at 50,000 leads, dev and the branch on the same laptop: one call result 34.6 ms before, 16.7 and 16.9 after; Seri's call backs 30.8, 9.1 and 9.2; Not called 100.9, 102.8 and 103.2; the first page 90.4, 90.5 and 89.7. The first version took one call result to 60 ms · a second bucket's row would have shown the first bucket's call · B16
- 2026-11-28 · "Received" and "Source" from the newest arrival that made the person new (`QUEUE.md`, "When a lead was received"), and the dropdown from what leads show; one statement in place of two. Timed at 50,000 leads, the code before and after, two rounds each on the same laptop: the first page 85.0 and 83.2 ms before, 91.9 and 93.0 after; one status 155.8 and 156.4, 93.7 and 100.1; a late page 121.4 and 124.3, 96.6 and 114.4; a name search 15.8 and 15.4, 12.1 and 11.7; one call result 35.9 and 36.9, 37.6 and 42.4; Seri's call backs 34.0 and 35.0, 33.1 and 34.1. A first version kept the two statements, and the first page took 145 ms: "Received" worked out for every lead, and every lead's conversation looked up before the sort · Jeel, decision 3 · B11
- 2026-11-28 · Tests: the live check's "Synced" checks listed · review of B01-B06
- 2026-11-28 · "Synced" reads when EZ Texting was last read (`ezt_last_read_at`), the checkpoint's time its fallback; proved in `admin-leads-live-check.ts` · B06
- 2026-11-27 · "Source reads `API` for every production lead" added to Not done, from `CLAUDE.md` §10's open items, which named it and nowhere else did · D03
- 2026-11-27 · Rewritten to the area standard: dated notes to this History, decisions to a table, the status precedence as numbered rules; the line that production had no robot calls "until `AUTO_CALLS` is on" corrected - automated calls are on in production since 2026-10-30; the queue's membership list replaced by a link to `QUEUE.md`; merged in: the page's switcher and tests from `FRONTEND.md` · docs standard · D18, D27
- 2026-11-23 · The response written down: its fields, and the types `AdminLeadPage` and `AdminLeadRow` · review R14
- 2026-11-22 · Rows new since the previous fetch flash only within one view: the record of rows seen kept every id ever shown, and every switch flashed the new view's rows · review M30
- 2026-11-22 · The sync line reads the poll interval as the worker does (`pollIntervalSeconds`): it fell back to 60 and took 0 at its word · review M17
- 2026-11-22 · `?page=` capped at 100,000 by the shared `parsePage`. It had reached the statement as whatever it parsed to - `2.5` skipped 75 rows, `1e30` was a 500 · review M17
- 2026-11-13 · A call back Seri booked: Callback booked in the Call column and its filter, after the two "yes" values; her booking alone is not Working · A15
- 2026-10-25 · The Call column after Step, and a Call filter between Source and Received - how the robot's call went. Timed, the code before and after: the first page 82 and 86 ms, one status tab 159 ms both times, a late page 124 and 123 ms; filtering on one result 39 ms · T23
- 2026-10-24 · Faster with no change to this page: "Closed" asks whether the lead has a missed call nobody returned, and that rule now lets Postgres work the missed calls out once per statement (`QUEUE.md`, History, T22): one status tab 175 to 156 ms, a late page 151 to 125 ms, the first page 92 to 84 ms, robot calls included · T22
- 2026-10-11 · The view kept in the address (`leads-view.ts`). It had been held in the page's memory, so on the Answering tab, opening a lead and pressing Back put the list on All again, page one, every time - found in the first week of real use, working down a tab one lead at a time · Jeel
- 2026-10-06 · Offers made ten tabs and Not interested eleven; with three-digit counts they no longer fitted at any width up to the 1440px the content is capped at, and "Awaiting reply" broke onto two lines inside its 32px track. The switcher's `dense` variant (12px sides instead of 16), options that never wrap, and a row that scrolls in its card - measured in `FRONTEND-STYLE.md`'s History · review
- 2026-10-06 · Timed against 50,000 leads: every lead, first page 3.3 s before, 0.18 s after; one status tab 5.7 and 0.34 s; a late page 5.1 and 0.27 s; a name search 0.07 and 0.03 s. Two statements, not three; no message looked up for the counts; the page's rows picked first; leads indexed by arrival (migration 013); "answered anything?" one look-up · migration 013
- 2026-10-06 · Step by the question's own name. It was the bare position, and the antibiotics flow's offers question - asked only of a lead who said No to question 1 - read "Q4", as if they had answered three; the API's `step` became text (`"Q2"`, `"Q1-a"`, `"done"`) rather than a number · flows
- 2026-10-06 · `declined`, Not interested: a lead who said No, then No thanks to the offers and to a rep · flows
- 2026-10-05 · `offers`, Offers: a lead who asked only for special offers - not Ready, since there is no call to make · Phase 5, flows
- 2026-10-01 · A missed call nobody returned reopens a closed lead, as Working, until someone gets back to them · Phase 4
- 2026-09-29 · A closed lead an agent picks up again reads Working. Until then it read Closed the moment its reply was read, while the queue showed "Working – Maya" · Jeel
- 2026-09-29 · Step became the question the lead is on now. It was the highest question *answered*, so it read one behind - "Answering · Q1" for a lead already past Q1, "Ready · Q3" for one who had finished - and said nothing about where a lead that stopped had stopped. The API field `stepReached` (a number) became `step` (then `1`-`3`, `'done'` or null); `conversations.step` already held it, so no database change · Jeel
- 2026-09-28 · Working and Closed added. The status had described only the SMS conversation: a lead that answered all three questions read Completed forever - untouched, called five times or finished alike - and, since nothing recorded that a lead was finished, it went back into the queue at the top for the next agent to call. `in_progress` and `completed` renamed with their labels; `?status=in_progress` and `?status=completed` are refused with a 400, as any unknown status is. For part of the day there were three closing outcomes - Sold, Not interested, Wrong number - shown as "Closed – Sold"; leads closed under them still read Closed · Jeel
- 2026-09-28 · Working and Closed made nine tabs, and the ninth wrapped onto a second line below 1366px; narrower tab sides kept all nine on one line down to 1280px, measured. Checked at 1280, 1366, 1440 and 1920px: all nine on one line, nothing overflowing the card, a row click opening the timeline, no console errors. The status tabs, underline tabs in the link blue, became the queue's navy switcher - Jeel: blue means the brand navy. `StatusIcon`, `LiveStatus` and `LeadStatus` moved out of the queue so both pages use them · Jeel
- 2026-09-28 · The page redesigned to match the queue - one card, the queue's segmented switcher in navy, signal bars, status icons and words, "Live · updated just now". Before: tabs, filters and table loose on the page; underline tabs in the link blue; columns Received, Lead, Phone, Source, Status, Step, Score, Last activity; a HOT / WARM / LOW pill beside a coloured score; coloured status pills; an opted-out row tinted red; a header with the title only; rows not clickable. A row opens the lead's timeline from the same day - it had waited on that page existing · Jeel
- 2026-09-28 · The sync line replaced a full-width yellow box, "No new leads pulled since ... - check the worker", which looked generated, dominated the page, and was wrong: it read the checkpoint's `updated_at`, which the poller wrote only when a new contact arrived, so on a quiet account it said "check the worker" about a worker polling every minute - locally it had for six days. The poller writes the checkpoint on every successful poll since · Jeel
- 2026-09-28 · An unknown filter value refused with a 400. This route had read one as no filter while the queue refused the same `?since=`; both use `parseSince` in `api/filters.ts` since, where the viewer's `?tz=` check also lives. Search escaped for `LIKE` (`db/sql.ts`); until then this page did not escape at all, and `%` matched every lead · review
- 2026-09-22 · Score and tier shown at every stage. They had been hidden until `completed`, on the reasoning that a partial score next to a final one invites comparing them; that cost more than it saved - a superadmin watching the flow could not see a lead gathering points
- 2026-09-21 · The status follows the conversation. Until then nothing advanced the conversation, so a lead who had replied still read `awaiting_reply`, and only the inbound arrow in Last activity showed it
- 2026-09-14 · Admin > Leads added to the plan, not in the original: every lead, with status tabs, filters, search and pages · Week 3 item 10
