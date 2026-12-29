# Automated outbound calls

**Status:** Done 2026-11-02 - T0 to T29 merged; live on production since 2026-10-30
([`auto-call-tickets/`](auto-call-tickets/README.md)).

The robot's call: most leads never answer the SMS questions, so the server calls a
lead who has not answered the first text, Seri, the AI agent, talks with them, and a
"yes" is put through to a person who is free. This doc is Phase 6's design and its
hub - who is called and when, how many at once, how a call is placed, its webhooks,
voicemail, what is saved and where it shows. What Seri says and does is
[`AI-AGENT.md`](AI-AGENT.md); who is free, the transfer, the hold line and a lead
calling back is [`AUTO-CALL-TRANSFER.md`](AUTO-CALL-TRANSFER.md); the fixed script the
robot said until B54 removed it is kept as a record,
[`AUTO-CALL-SCRIPT.md`](AUTO-CALL-SCRIPT.md). The dialler is
`backend/src/worker/auto-calls.ts` with `backend/src/db/auto-dial.ts` and
`backend/src/core/auto-dial.ts`; a call is placed by
`backend/src/worker/place-auto-call.ts` and answered by the `/auto/*` webhooks in
`backend/src/api/twilio-webhooks.ts`.

## How it works

### The whole flow

```
LEAD ARRIVES
  -> text: question 1, at once
       replies -> the SMS flow; never called
       no reply 1 hour after the text -> AUTOMATIC CALL, if all of these hold:
           inside 11am-5pm (else at 11am the next calling day, oldest first)
           someone is free to take a "yes", and nobody is on hold
           its bucket's calls on, and Seri on for it (off: not called)
           not picked up by an agent, not Closed, not blocked
           never called by the robot before
         no answer  -> No answer
         voicemail  -> the voicemail message -> Voicemail left
         picks up   -> Seri (AI-AGENT.md); she cannot take it -> a goodbye,
                       and a call back due now
  -> day 7 -> expires, as every conversation

TRANSFER (Seri's "Great, connecting you now." + recording notice)
   lead already picked up by someone who is free -> they ring alone first, 25 s
       not free, or not taken -> on to everyone free; whoever takes it holds the lead
   otherwise -> everyone free rings for 25 s; the first to accept holds the lead
   nobody accepts:
       someone is on a call, or writing the note of one -> HOLD
           hold music, and "You are next." / "You are number 2 in line."
           someone comes free (note saved or skipped, or switched on)
               -> the lead who has waited longest rings them alone, 20 s
                  taken -> theirs; not taken -> back on hold, never offered
                  to them again (rang out: their switch off, as above)
           checked again every 30 s:
               nobody coming for them any more        -> busy line
               10 minutes (safety stop)               -> busy line
       nobody on a call or writing a note -> busy line at once
   busy line: "All our agents are busy right now. An agent will call you back shortly."
       -> the lead goes to the top of the agents' queue as "Wants a call"

LEAD CALLS (480) 470-8259 BACK
   -> whoever holds them -> else the last agent who called them -> else everyone free
   -> nobody -> missed call (INCOMING-CALLS.md, "A missed call")
```

What Seri says is `AI-AGENT.md`'s; the transfer and the hold line
`AUTO-CALL-TRANSFER.md`'s.

### When a lead is called

The robot is the worker's last job on each tick, about every 30 seconds, while
automated calls are on and calling is set up (`worker/auto-calls.ts`,
`dialDueLeads`). So a call goes out within a tick of the hour being up - the half
minute's wait plus the tick's other work, the poll first.

A lead is called (`leadsToCall`, `db/auto-dial.ts`) for its newest conversation -
the one the call records (B15) - and **by that conversation alone** (B17): a person
back for a new bucket counts as a new lead, with its own robot call (`BUCKETS.md`,
decision 4). It is called when:

- that conversation's first text went out at least `auto_call_wait_minutes` (60)
  ago - its `question_sent_at` - and it is still open: not answered, expired or
  stopped;
- the lead has not replied since the conversation began - no text from it, **and no
  call from it either**: a lead reaching us by phone is a person's to deal with;
- nobody holds it, and nobody has worked it since the conversation began
  (`workedSinceSql`, `db/lead-state.ts`: a note, a callback, an outcome - Closed
  among them - an agent's call or text);
- its number is not blocked (a block lifted by START is not) - a block is the
  person's, whatever the bucket - and holds a permission to be called, which every
  lead from EZ Texting has (`mayCallSql`; `PERMISSIONS.md`); and the conversation has
  not had its robot call: a call Twilio never placed is not one, up to three ("When
  Twilio refuses");
- **its bucket places calls** - the bucket of the conversation's flow (B34):
  its calls switched on ("A bucket's switch") - the one switch, Seri's too since
  B58 - and Seri able to answer them: a knowledge pack for it (B36: without one she
  knows nothing of it) and her key (`callableBucketSql`, `SERI_CALLS_BUCKET_SQL`,
  B53, B54). Every call is hers, and what it says outside her own words is the
  bucket's (B50, B53); with its calls off, none of its leads is called - a call to us
  is still hers (F47), and so is her next-day call (F48): the switch stops her calls
  to its leads only. Whether any bucket's calls are hers - on with a pack - with her
  key (`readSeriCallsAnywhere`) is read once a look; each bucket's own switch is read
  with its leads.

So nothing from an earlier conversation stops a later one's call - closed as sold, a
reply, an agent's work, the robot's call. Texts, notes, outcomes and an agent's calls
count from the instant the conversation began, on our own clock
(`sinceConversationSql`, B14); the robot's calls by the conversation they name. Whoever
holds the lead now stops it, whenever they picked it up.

**The order.** New leads first - those whose conversation began after
`auto_calls_since`, when automated calls were last switched on ("Leads already
waiting"), and after their bucket's calls were (`buckets.calls_since`, B34): the
later of the two counts - then the ones already waiting. So a bucket switched on
later has its backlog called after every bucket's new leads, never ahead of them
(T27). Within each, those Twilio has refused
fewest times for our account for that conversation first (`not_placed`), so the first
try after a pause goes to a lead it has not tried; then oldest first, by when the
first text went out. A lead whose hour ended outside the calling hours is called at
the start of the next ones, before newer leads. Only conversations begun in the last
30 days are looked at (`LOOK_BACK_DAYS`): none stays open that long.

**How fast it is.** The look reads the open conversations, each kept when it is its
lead's newest (`isNewestConversationSql`), not every lead: about 1 ms at 50,000 leads
(`npm run speed`, "the robot"); about 2 ms with 200 due. The buckets that may be
called are read once a look, as a list of their flows (`callableFlowsSql`, B34):
joined to each conversation instead, they took it from 1.2 to 2.0 ms - all of it
planning the larger join, none running it. As built, 1.3 ms against 1.2 before, and
2.2 to 2.5 against 1.9 to 2.1 with 200 due - `dev` and the branch on the same
database.

**The hours** are `auto_call_hours_start` and `_end` in `auto_call_time_zone`, on
`auto_call_days` (`readCallHours`, `db/call-script.ts`), checked in that zone
(`insideCallHours`, `core/auto-dial.ts`). The start and end fall back together to
migration 015's when either is malformed or the end is not after the start; the
zone, the days and the wait each fall back on their own. A typo never moves the
calls to another time.

**Outside production only the test numbers are looked at at all**
(`AUTO_CALL_TEST_NUMBERS`), so a laptop's fake leads are never even tried. Each lead
is then **asked again just before its call** (`stillDue`): the calls of one look go
out one after another, each waiting on Twilio, and meanwhile a lead may reply, ring
us or be picked up. Then it is placed - "How a call is placed".

### The next-day call

A person whose call Seri could take and who hung up before giving a time - on her,
or before she answered - is due **her call on the next calling day** (F25,
`MISSED-CALLS.md`, "The next-day call"). Who and when are decided here; placing it,
her words and the voicemail are F26-F28's.

- **Who** (`callBacksDue`, `db/call-backs-due.ts`): per person, their newest call
  with `seri_ready_at` - a call to us missed, a list customer's 1 handed to her, her
  own yes nobody took that she came back to - ended, taken by no person, no callback
  booked from it, and no result but a hang-up (`hung_up`, `transfer_missed`, none):
  a stop or a "not interested" is no call to return. Nobody has got back to them
  since (`nobodyGotBackSince` for a lead; the Missed calls card's rule,
  `listNobodyGotBackSince`, for a list customer); a call permission and not on the
  DNC list (`mayCallSql`); no next-day call for that call yet, nor one of theirs
  under way; a list customer with no robot try due. Three missed calls from one
  person are one next-day call. Keyed on `seri_ready_at`, so no call from before
  Phase 11 ever comes due.
- **When** (`nextDayCallFrom`, `core/call-back-day.ts`): the next calling day after
  the day they called - Friday's, Monday - at about their time of day, moved inside
  the hours: before they open, the opening; at or after they close, that day's
  first hour. In the hours' zone, as the robot's days are.
- **Once per missed call**: the next-day call names the call it returns
  (`calls.call_back_of`, 065) - one per call, ever - and is left out of the robot's
  one call per conversation (`calls_one_automated_per_conversation`).
- **The day, in her words** (`dayWords`): "yesterday", or "on Friday", in the
  person's zone - never the time (F27).
- **Placed first in each look** (F26, `worker/auto-calls.ts`): before any new lead's
  first call, in the same room - so only inside calling hours and only while
  someone is free to take its transfer: a day with nobody leaves it due for the next
  calling day. **Never a bucket's calls switch** (F48): they called us, so it is no
  call to its leads. The room is made whenever she takes calls at all - a bucket
  with a pack, and her key (`seriTakes`, `readSeriTakesAnywhere`) - even with every
  bucket's calls off, and her health is asked first for every bucket with a pack
  (`seriBucketIds`). The due read leaves out a call whose bucket Seri cannot take
  now - no pack, held back (B41) - and, outside production, any but a test number,
  so a look never refuses the same one twice. `placeCallBack`
  (`worker/place-auto-call.ts`) places it as her own calls are: the row first
  (`startCallBack`, `db/auto-calls.ts` - the call it returns and the person locked;
  `not_found`, `already`, `blocked`, `no_permission`, `got_back`, `bucket_off`,
  `not_test_number`, each recorded `call.refused` with `callBackOf`), then Twilio
  once, answered at `/auto/answer` with voicemail detection, where Seri takes it in
  `call_back`. **One try**: no answer, a voicemail or a hang-up settles it
  (`settleAutomatedCall`), and the person stays in the queue or on the Missed calls
  card for an agent. **Never a list customer's try** (`settleListTry` and the lists'
  own sweeps leave it out; the results file's Last call is the robot's).

### Leads already waiting

When automated calls are switched on, the leads already waiting for a reply are
called too. Nothing is started or stopped by hand.

- **Which:** every lead the robot would call anyway ("When a lead is called"),
  whenever it arrived. One whose conversation expires at 7 days is not called.
  Outside production, the test numbers only.
- **When:** after new leads. A new lead keeps its call an hour after its text; the
  waiting ones fill the room left - five calls for each person free, less the calls
  going ("Traffic") - oldest first, so the lead nearest expiring goes first. Inside
  the calling hours only, as every call. With people free and no new lead due, the
  first calls after switching on go to them.
- **Once for each conversation, as every lead.**
- **Switched off and on again:** the leads that arrived while it was off are waiting
  ones too, called after the new ones.

**When they were switched on.** When the worker starts with automated calls on after
they were off - or never on before - now is when they were switched on
(`recordAutoCallsSwitch`, `settings.auto_calls_on` and `auto_calls_since`). It
decides only the order: `leadsToCall` puts the leads whose conversation began after
it first (`ORDER BY c.created_at > since DESC`), and
those whose began before it - while automated calls were off, or before they were
ever on - after them. A restart while
on changes nothing. Each switch-on is recorded with the start it replaced
(`auto_calls.switched_on`). A value in `auto_calls_since` that is not a time is an
error, never a guess (`autoCallsSince`). Switching the robot on and off is the
`AUTO_CALLS` variable (`ENVIRONMENT.md`), changed as `DEPLOY.md` says.

### A bucket's switch

Each bucket's calls are switched on and off on their own (B34; `BUCKETS.md`,
"What each bucket has"). Every call is Seri's (B54), so since B58 this is her switch
too: on, she calls the bucket's leads; off, nobody does. Her own switch for a bucket
(B35) was joined into it by migration 044 - on only where both were on
(`AI-AGENT.md`, section 7). `AUTO_CALLS` stays the switch for the whole app: off, no
bucket is called.

- **How:** `npm run bucket -- calls <key> on|off` on the server (`cli/bucket.ts`;
  production's command line is in `DEPLOY.md`), `npm run dev:bucket` locally. A key
  it does not know lists the buckets there are, with their switches; nothing is
  changed. Or Admin > Configuration's Calls card, the bucket picked at the top
  (B32; `ADMIN.md`, "The texts and calls switches"): the same switch, by the
  superadmin who clicked.
- **Refused on** without `OPENAI_API_KEY` or for a bucket with no knowledge pack -
  Seri could take none of its calls - by the command and the website alike
  (`callsRefusal`, `core/bucket-args.ts`, B58; before it the command switched and
  only said so). Nothing is written; off always works.
- **Where:** `buckets.calls_on` (`SCHEMA.md`). A new bucket starts off. Antibiotics
  was switched on by migration 034, its start copied from `auto_calls_since`, so
  nothing changed for it.
- **When it counts:** read at every look, and again as each call is placed, under
  the lead's lock (`bucket_off`, "How a call is placed") - the next call follows it
  with no restart; a call already going goes on.
- **Switched on**, `buckets.calls_since` is now, and the bucket's leads already
  waiting are called after every bucket's new ones ("The order"). Switched off, it is
  left as it was.
- **Recorded:** `bucket.switched`, `which: 'calls'`, with the start it replaced
  (`switchCalls`, `db/buckets.ts`; `AUDIT.md`). A switch to what it already is writes
  nothing.

### Traffic

The robot slows down and stops by itself:

- never more than five calls at once for each person free;
- none while anyone is on hold;
- none when nobody is free;
- none outside the calling hours.

Seri's next-day calls take the room first (F26, "The next-day call"), the leads what
they leave, the lists what the leads leave.

The room (`callsToPlace`, `core/auto-dial.ts`; `dialRoom`, `db/auto-dial.ts`) is
`auto_call_calls_per_person` calls for each person free (`FREE_SQL`,
`AUTO-CALL-TRANSFER.md`, "Who is free") less the robot's calls still going with
nobody on them - no end, started within 10 minutes (`UNDER_WAY_MINUTES`) - and every
call to us Seri is on while no person has it (F18, `MISSED-CALLS.md`): she may put
that caller through, so it needs a person as her own calls do. It does
not depend on Seri (C11): every bucket's calls off, or nobody to answer, keeps her
leads out of it - the look's `room` is then none, though her next-day calls still take theirs (F48) - and leaves the rest to the call lists
(`CALL-LISTS.md`, "When list calls go"). Her leads take it first; list customers
what they leave (`listRoom`), at most `auto_call_calls_per_person` a look. A call
taken by someone is theirs, so they are no longer free. With two people free and
three calls going, seven more go out; with one free, five in all. **A list
customer's call** (`CALL-LISTS.md`) is an automated call like a lead's: it takes a
place in the room while it goes, holds the robot while it waits on hold, and counts
towards Twilio's reports not reaching us (C05).

The setting is 5 (migration 021), read on every look (`readCallsPerPerson`); anything
but a whole number from 1 to 10 is 5. It is shown on Admin > Configuration > Calls.
More calls at once means two "yes"es can come together: the second rings whoever is
still free, and with nobody left it waits on the hold line while someone is on a
call or being rung - the robot then places nothing until it is taken or sent to the
busy line (`AUTO-CALL-TRANSFER.md`, "The hold line"). Twilio places an account's
calls at its own pace, one a second unless raised, and holds the rest in line for a
moment rather than refusing them.

Nothing at all is placed while the first two, or the last, of these hold; the
other two - every bucket's calls off, nobody to answer - are Seri's, and stop her
leads only, leaving the room to the call lists (C11):

- **a lead waits on hold** - counting only a hold younger than the safety stop and
  two minutes: no real one lasts longer, so an older one is a call whose end never
  reached us (the hold watcher ends it from Twilio's record), and it must not stop
  the robot for good;
- **Twilio's reports are not reaching us** - a call of the robot's placed 3 to 60
  minutes ago (`SILENT_AFTER_MINUTES`, `SILENT_FOR_MINUTES`) with neither an end nor
  Twilio's verdict on who answered; every call has one or the other within a minute
  and a half, ringing out included. Each new call would reach a lead as Twilio's
  "application error" and use up the one call their conversation gets. Logged once, as an error,
  `auto_call.webhooks_silent` - `PUBLIC_URL` wrong, the api down, or switched off
  without the worker;
- **every bucket's calls are switched off** ("A bucket's switch") - someone's
  decision, not a fault: logged once at info, `auto_call.calls_off`, and
  `auto_call.dialling_again` when one is switched on;
- **nobody to answer in a bucket whose calls are on** - no pack for each, or her key
  not set - logged once, `auto_call.no_caller`; each call is held to its own
  bucket's switch when placed ("How a call is placed");
- **Twilio refused one of a lead's calls for our account's reasons, or never
  confirmed placing it, in the last 15 minutes** - logged once, as an error,
  `auto_call.twilio_refusing` ("When Twilio refuses"). A list customer's call
  refused does not count: old numbers are refused more often than new leads', and
  must not pause Seri - it pauses list calls only (C11).

**And nothing is placed in a bucket** - its calls on, a pack, her key - while it is
**held back** (B41):
OpenAI not answering a one-word check, asked at most once a minute and only when there
is room to place calls - every such bucket, OpenAI being the same for all
(`ai_agent.openai_down`) - or that bucket's last three calls of hers all falling
back, the latest within the same 15 minutes (`ai_agent.fallbacks_paused`) -
`AI-AGENT.md`, "The check before calling". Each is logged once when it starts, naming
the bucket (`bucketId`), and `auto_call.dialling_again` with the `bucketId` when it
ends. A bucket held for its fallbacks leaves the others' calls going - the look
leaves only the held ones out (`leadsToCall`'s `held`); OpenAI down holds every one,
so none of her leads is placed - list calls take the room (C11). A conversation's one call is never spent on a broken Seri. A
bucket she is off for is not called at all, so neither is asked for it.

**One look at a time.** The room and the leads are read holding an advisory lock
(`withDialLock`), so two workers never dial together; a connection whose lock could
not be let go is thrown away, never handed back holding it. The same conversation is
never called twice regardless (`startAutomatedCall`,
`calls_one_automated_per_conversation`).

**Calls that never reached Twilio.** A call of the robot's whose placing Twilio never
confirmed - its row is left when Twilio's answer does not come, in case it went
out - is closed after 10 minutes with no webhook naming it: `failed`, `not_placed`,
not the lead's call ("When Twilio refuses"), its `call.ended` saying `no_webhook`, all
that is known (`closeUnplacedCalls`). A webhook naming it after that is not taken
for it (`linkAutomatedCall`).

### When Twilio refuses

Each conversation gets one robot call, and a problem with our own Twilio account - a wrong
key, the account suspended, too many requests - must not use it up: otherwise, with
5 people free, 5 leads every half minute would be refused, none ever called.

- **Refused for the lead's own number** - not a valid number, not reachable, or one
  Twilio will not call (Twilio's codes 13223, 13224, 21211, 21214, 21216, 21217;
  `refusedForTheNumber`, `core/auto-dial.ts`): the conversation's call, used - `failed`,
  `unanswered`, `auto_call.failed`. Trying again would only be refused again.
- **Refused for any other reason** - the key, the account, a limit, a setting, or no
  code at all: **not the conversation's call**. The row is kept, ended `failed` with
  `script_result` `not_placed`, its `call.ended` saying `reason: not_placed` with
  Twilio's status and code (`failAutomatedCall`); `auto_call.not_placed` (error).
  The lead stays due. A list call's try is settled in the same transaction (C16,
  `CALL-LISTS.md`, "Tries").
- **Never confirmed** - Twilio did not answer, and no webhook named the call within
  10 minutes (`closeUnplacedCalls`): `not_placed` too.
- **The robot stops for the rest of that look** at such a refusal, or at a request
  Twilio did not answer - the next would go the same way - **and pauses for 15
  minutes** after a `not_placed` (`REFUSED_PAUSE_MINUTES`, `dialRoom`'s `refused`).
  Then it tries again: one call first, to a lead it has not tried, and carries on if
  Twilio takes it. A long outage costs one try every 15 minutes, never a lead.
- **Three `not_placed` for one conversation and its call counts as used**
  (`NOT_PLACED_LIMIT`, `core/auto-dial.ts`; `automatedCallUsedSql`, `db/auto-calls.ts`) - so a refusal of
  the lead's own that we take for ours cannot hold the robot on that lead for ever.
  Counted per conversation (B17): a person back for a new bucket starts from none.

A `not_placed` call never reached the lead, so no screen shows it: not the
timeline, not the incoming-call card, and Admin > Leads reads Not called. The
database keeps the rule: `calls_one_automated_per_conversation` (migration 030) covers
every automated call but `not_placed` ones - so a conversation can have a fresh row
after one, and two placements still cannot race, since a row being placed has no
result yet. One per lead (`calls_one_automated_per_lead`, 014) kept the same rule
until migration 031 dropped it (B17): it would refuse a new bucket's call.

### How a call is placed

One path, `worker/place-auto-call.ts` (`placeAutoCall`), for the dialler and the dev
command:

1. **The row first** - `startAutomatedCall` (`db/auto-calls.ts`), one transaction
   with the lead locked: the call's `calls` row (`direction = 'automated'`, no
   agent) and its `call.started` record. It refuses, writing no row and recording
   `call.refused` with why: `not_found`; `blocked` (the do-not-call list);
   `no_permission` (the number holds no permission to be called - `PERMISSIONS.md`);
   `already_called` (the conversation has had its call, asked of that conversation -
   B17); `bucket_off` (the conversation's bucket has its calls switched off - since
   the dialler looked, B34 - Seri's too since B58); `no_caller` (Seri cannot take the
   call - the bucket has no pack, or she is not reachable - and every call is hers,
   B54);
   `not_test_number`.
   Whether Seri can be reached - her key, OpenAI answering - is the dialler's
   reading, passed in (`seriOn`); the bucket's calls switch and pack are read here. Switched off
   between that and the answer - a moment's window, the switch read again by
   `/auto/answer` - the lead hears a goodbye and a call back is booked due now ("The
   call's webhooks").
   **The row names the conversation the call is for** (`conversation_id`, B15):
   the lead's newest, the one whose unanswered first question made it due. The
   dialler takes it from `stillDue`, asked just before the call, so it is the one
   due then; the dev command takes the lead's newest. The database holds the rest:
   the lead's own conversation, never another's; one automated call per
   conversation (`SCHEMA.md`, `calls`). Read for what the call stops - an answer on
   it stops only its conversation's questions (`STATE-MACHINE.md` rule 2d) - for
   Admin > Leads' Call column and for the bucket the timeline names (B16), and for
   whether the conversation has had its call (B17), and for the lines it says - its
   bucket's (B18, B50).
   A stop said on the call, and a missed "yes", stay the person's, whatever the
   conversation.
2. **Then Twilio, once** - `integrations/twilio-calls.ts`, the only file that rings a
   phone through Twilio's API. Ten seconds, and the library's own retry off: a
   request Twilio has not answered is given up, never repeated, since it may have
   gone out and a second could ring the lead twice.
3. **Twilio's answer.** Placed: its id is kept on the row. Refused (a 4xx): the row
   is ended as `failed`, recorded with Twilio's status and error code - never its
   message, which can quote the number - as the lead's call if Twilio refused their
   number, otherwise `not_placed` ("When Twilio refuses"). No answer, or a 5xx: the
   row is left as it is; if the call did go out, its first webhook fills in the id.

**A list customer's call** (`CALL-LISTS.md`, C12) takes the same three steps through
`placeListCall`: the row first - `startListCall` (`db/list-calls.ts`), the customer
locked and their list read `FOR SHARE`, so a pause waits for the start or the start
sees the pause; refused, with `call.refused` naming the customer, as `not_found`,
`list_not_calling`, `blocked` (stopped `stopped_dnc`), `lead` (stopped
`stopped_lead`), `not_due`, `under_way` (a call to them or their phone) or
`not_test_number` - then Twilio once, answering at `/auto/list-answer` with its
status and voicemail verdict at the lead's routes, then its answer kept as a lead's.
The locks are taken in a statement of their own before the checks are read, so a
call another start committed meanwhile is seen.
   A row whose call never went out is closed after 10 minutes ("Traffic").

**Outside production, only our own phones are rung** - the numbers in
`AUTO_CALL_TEST_NUMBERS`; what it holds, and how a mistyped entry is counted, is
`ENVIRONMENT.md`'s. It is checked in step 1 (`mayRing`), so the dev command and the
dialler both obey it.

**What Twilio is asked for** (`automatedCallRequest`): our number as caller ID; the
phone rings up to 60 seconds (`LEAD_RING_SECONDS`), long enough for a voicemail to
answer; voicemail detection beside the call, not in front of it (`asyncAmd`,
`DetectMessageEnd`), so the lead hears Seri at once and the verdict arrives later
("Voicemail"). A list customer's call also sets `machineDetectionTimeout` to 25
seconds (`LIST_AMD_TIMEOUT_SECONDS`, C16): its keys outlast it, so the verdict comes
before the goodbye could; Seri's calls keep Twilio's own. Nothing is recorded: the recording, and
its notice, start only with a transfer (`AUTO-CALL-TRANSFER.md`, "The transfer").

### The call's webhooks

Each names the call's row, `?call=<id>`, in the address Twilio signs, so the row
cannot be swapped: a request for row 43 signed as row 42 is refused. A webhook whose
row is not an automated call, or is linked to another Twilio call, is not acted on.
All ten answer 404 while automated calls are off, and 403 unsigned (`TWILIO.md`,
"Why the webhooks can be trusted"). The paths are constants in
`integrations/twilio.ts` (`AUTO_ANSWER_PATH` and the rest).

| Webhook | What it does |
|---|---|
| `POST /api/webhooks/twilio/auto/answer` | The lead picked up: the call is connected to Seri (`seriTwiml`, `AI-AGENT.md`, section 2). She cannot take it - on her own call, its bucket's calls switched off since the call was placed (never on her next-day call, F48), her key gone, the bucket's pack unknown: "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!" in the bucket's voice, the call ends `callback_booked`, and a call back due now, open to everyone, is booked with it, so the lead is first in the queue (`auto_call.seri_unavailable`; `CALLBACKS.md`, "Seri's call backs"). Anything wrong - no row, the database down - ends the call quietly, never Twilio's "application error" |
| `POST /api/webhooks/twilio/auto/status` | How it ended, saved as every call's end is (`finishCall`): outcome, talk time, `call.ended`; then a call with no result yet given one - `transfer_missed` for a yes nobody took (held, or her transfer taken by nobody, F23), `hung_up` or `unanswered` otherwise - and a list call's try settled in the same transaction (`settleAutomatedCall`, C16). Never a missed-call text |
| `POST /api/webhooks/twilio/auto/amd` | Who picked up, kept as `answered_by`, then acted on: a machine gets the voicemail message - a list call's, its list's voicemail line (C16) - a fax is hung up on - the beep decides ("Voicemail"). Twilio has its answer first |
| `POST /api/webhooks/twilio/auto/claim` | A person accepted the transfer: the call and the lead become theirs (`takeTransfer`), run on their leg before they are connected |
| `POST /api/webhooks/twilio/auto/after` | The transfer's ringing is over: taken, nothing more; the lead's own agent did not take it, everyone else free rung; not taken, the hold line or the busy line; whoever let it ring out switched off. A ring from hold not taken: back on hold. The address names who was rung - `holder`, `rung` or `offer` (`AUTO-CALL-TRANSFER.md`) |
| `POST /api/webhooks/twilio/auto/hold` | A lead waiting on hold: their place, a track of hold music, then back here; nobody coming any more, or the safety stop, the busy line. Asked when a track ends, and by the hold watcher (`via=watcher`) (`AUTO-CALL-TRANSFER.md`, "The hold line") |
| `POST /api/webhooks/twilio/auto/offer` | A lead on hold ringing the one person who came free, for `auto_call_offer_ring_seconds` (`AUTO-CALL-TRANSFER.md`, "The next person who comes free gets the waiting lead") |
| `POST /api/webhooks/twilio/auto/list-answer` | A list customer picked up (`CALL-LISTS.md`, C15): a second of quiet, then the list's message and ask, filled for them - caller's name, first name, product - in its bucket's voice, inside a keys-only `<Gather>`: one key, 8 seconds after the ask (`listCallTwiml`). Nothing found, or the database down, a quiet hang-up |
| `POST /api/webhooks/twilio/auto/list-key` | Their key, or none, with which asking it was (`ask`). 1: kept with `list_call.pressed` (`listCallResult`), then "Connecting you now" and put through as Seri's "yes" (`planListYes`) - rung, on hold, or the busy line kept `transfer_missed`. 2 (C17): kept with the customer's link made ready, the form-sent line, the call ended `link_sent`, and the link texted once Twilio has its answer (`sendFormText`, `CALL-LISTS.md`, "The form"). Any other key, or nothing: the ask again; after the second, the goodbye line, kept `no_response` - unless Twilio's verdict is still to come, or a machine's voicemail is about to take the call: silent waits first, a key still heard (`ask=wait`, "Voicemail", C16). Each write reads Twilio's verdict in its transaction: once the voicemail has the call, nothing is done, and a 1 written first makes the verdict carry on |
| `POST /api/webhooks/twilio/auto/ai-after` | Only on a call Seri took: her part is over, and her action is carried out with this phase's code - the transfer, the link, a stop's block, a goodbye's result - or, when she failed, the same goodbye and call back as `/auto/answer`'s (`AI-AGENT.md`, section 3) |

`/incoming/claim`, a person taking a lead's call back that rang everyone free, is
also answered only while automated calls are on (`AUTO-CALL-TRANSFER.md`, "A lead
calling back").

### Trying it locally

`npm run dev:auto-call -- <phone>` (`scripts/dev-auto-call.ts`) calls the local lead
with that number. It needs, in the environment the api runs with: calling set up,
`PUBLIC_URL` a tunnel, `AUTO_CALLS=on`, and the number on `AUTO_CALL_TEST_NUMBERS`
(`ENVIRONMENT.md`) - checked before anything is written. No `twilio:configure`: each call carries its own
webhook addresses, so the number and the TwiML App are not involved. It refuses in
production (`NODE_ENV`). Setting up the dev number: `TWILIO-SETUP.md`.

One phone gets one automated call - one lead per number, one call per conversation,
and a test lead has one - so two flags, for the local database only:

- `--again`: when the lead holding the number has had its call - for its newest
  conversation, the one a call is for - the number is given
  to a fresh test lead, as if the partner had sent it new, and that lead is called -
  otherwise the lead holding it is. The old one keeps all its history under a
  made-up number, `+1555` and its id; nothing is deleted.
- `--unblock`: lifts the block a stop test left on the number, released as
  `dev_test`, so the next test can call it.

**A lead it calls has a text conversation**, as every lead the poller saves has: the
fresh test lead, or one made by hand without one, is given one - open, on the first
question, marked as sent with its seven days to reply, as the opener marks it once
the text goes out - but nothing is texted. With it comes the lead's arrival in the
bucket, as the poller writes one (`seedConversation`, `TESTING.md`, "Seeding a
lead"). So a test lead is what the robot calls:
asked by text, no reply. Marked as sent, the opener retry never takes it for a first
question that failed and texts the phone; and the queue, which reads each lead's
newest conversation, lists it once an agent holds it after a transfer.

**Seri's next-day call** (F26) is placed by the dialler from the next calling day. On
a walk, `npm run dev:call-back -- <phone>` (`scripts/dev-call-back.ts`) stands in for
the clock and nothing else: the phone's call due one is read as the dialler reads it -
every rule but the time - and placed through the dialler's own path, now. Same
needs and the same refusal in production as `dev:auto-call`; still one per missed
call, so a second walk needs a new missed call. Placed the same day, she names the
day ("on Sunday"): "yesterday" is the next day's word.

### Where it shows

| Screen | What |
|---|---|
| Lead timeline and workspace | "Automated call · voicemail left", "· said yes · Maya Chen took it · 2:14", "· said yes · nobody took it", "· link sent", "· not interested", "· opted out", "· no response", "· hung up", "· no answer", "· callback booked" (`TIMELINE.md`, "The robot's call") - with her conversation underneath, under **Seri** ("A call Seri took"); a past call of the robot's script, its answers under **Answers**. "Phone call - automated questions stopped" once the lead has talked to her (`STATE-MACHINE.md`, "2d") |
| Agents' queue | A "yes" nobody took: first, the longest waiting on top, "Wants a call" - and a Wants a call badge on the lead's card - until an agent calls or texts them, answers when they ring, or saves an outcome. A call back Seri booked, once due, beside it at the top, "Callback · 3:00 PM" in bold (`QUEUE.md`, "Who is in it", "The order", "The tag"; `CALLBACKS.md`, "Seri's call backs") |
| Admin > Leads | A **Call** column with the robot call's result - "Voicemail left", "Said yes · nobody took it", "Calling now" - and a filter on it. No new status or tab: a lead is on two tracks at once, "Awaiting reply" and "Voicemail left" (`ADMIN-LEADS.md`, "Call") |
| Admin > Configuration | On its Calls tab, the bucket's call lines - what its calls say outside Seri's words - beside its Calls switch, Seri's, and the settings a call reads - on or off, hours, time zone, days, the wait, ring times, calls at once, the hold stop, the call-back number; the link text with the other texts, on Texts. Read-only but for the bucket's Calls switch - Seri's since B58 - and, on Texts, its Texts switch (`ADMIN.md`, "The automated call") |
| App bar | The "Taking calls" switch (`AUTO-CALL-TRANSFER.md`, "The "Taking calls" switch") |
| Incoming-call card | "Transfer · said yes"; for a lead returning the robot's call, "Calling back · automated call, 28m ago" (`INCOMING-CALLS.md`) |

### Seri, the AI agent

Every answered call is Seri's, in every bucket (B54): `/auto/answer` connects it to
her, and `/auto/ai-after` carries out how her part ended through this phase's code -
her transfer through `planYes` and `yesTwiml` (`AUTO-CALL-TRANSFER.md`, "The
transfer"). There is no backup: when she cannot take a call, or fails during it, the
lead hears a goodbye and a call back is booked due now (`AI-AGENT.md`, sections 2 and
3). How she talks, decides and is switched on is `AI-AGENT.md`.

### Voicemail

When a machine answers, the voicemail message is left once its greeting is over -
"Hi, this is Seri calling from eDrugstore with a quick message... Please call us
back at 4 8 0, 4 7 0, 8 2 5 9..." - and the call ends, saved as `voicemail_left`.
The words are the call's bucket's `voicemail_body` (B50), said in its voice (B53),
the number read digit by digit (`spokenNumber`). The rules are pure, in
`core/call-script.ts`: `machineVerdict`, `onVerdict`, `voicemailLine`.

**Seri's next-day call** (F28, "The next-day call") leaves its own message - the
bucket's `call_back_voicemail_body` (066), written for the person by
`callBackVoicemailBody`: their first name, made fit to say, or "Hi," with none;
the day they called (`dayWords`, in their zone); our number - and no offer.
Antibiotics': "Hi Ana, this is Seri from eDrugstore. We saw you called us on Friday
and wanted to get back to you. Please call us back at 4 8 0, 4 7 0, 8 2 5 9. Thank
you, and have a great day!" `/auto/amd` decides it first (`callBackPerson`), so a
list customer's next-day call leaves it too, not the list's line.

**How it is known.** Twilio listens beside the call from the moment it is answered
(`asyncAmd`, `DetectMessageEnd` - "How a call is placed") and posts its verdict to
`/auto/amd`: for a machine, once its greeting is over. Seri starts at once
regardless, so a lead hears no delay.

**Twilio can be wrong, and a greeting can sound like an answer** - the two reasons
for the rule below. On real calls to a person Twilio mostly says `unknown` or
`human` after a few seconds - but it has said `machine_end_other`, after its full 30
seconds, of a person who had said "Yes." and was being put through. And a greeting
talks: "Sorry, no one is available" reaches Seri as the lead saying no.

**The beep decides** - `onVerdict`:

| Twilio says | Nothing said yet | After the lead said anything to Seri | A key pressed, or someone took the transfer |
|---|---|---|---|
| `machine_end_beep` - the beep heard | the message | **the message** - what she heard was the greeting | carries on - a person |
| `machine_end_silence`, `machine_end_other`, `machine_start` - no beep | the message | carries on - a person Twilio took for a machine | carries on |
| `fax` | hung up on (`unanswered`) | carries on | carries on |
| `human`, `unknown` | carries on | carries on | carries on |

What the lead said and the keys they pressed are read from her turns (`call_ai_turns`,
`KEY_TURN_PREFIX`). A call that has its result already, or is over, is left alone.
Only the first verdict is acted on: Twilio sends one, and a repeat changes nothing
(`recordAnsweredBy` keeps the first). Her goodbye, the link or a call back waits for
the verdict - up to 15 seconds after her last line - so a greeting she took for a
"no" still gets the message when its beep comes (`AI-AGENT.md`, "Voicemail while she
talks").

**Taking the call over** (`actOnVerdict`, `db/auto-calls.ts`): the call row is locked
while it decides - the same lock her result is kept under (`keepCallResult`), so a
result arriving at that moment waits, then finds the message has the call. The result
is saved first, then Twilio's API replaces whatever the call is doing - Seri talking,
a transfer ringing, the hold music - with the message (`replaceCall`,
`voicemailTwiml`); refused - the call already over - the result is rolled back, and
the call's end gives it one. Only Twilio's own refusal counts as one: a request that
got no answer in time is taken as done. A ring from hold the message cuts short is
ended with it, `failed`, so its person is free at once. A second's quiet comes after
the message, so its end is not cut off.

**What Twilio sends after a takeover changes nothing** (`takenByVerdict`) - it is the
page the message replaced: `/auto/after`, when a transfer was ringing - reported
`no-answer`, as a ring let run out, and nobody is switched off; `/auto/ai-after`, the
end of Seri's session - her action is not carried out. Each is logged as
`auto_call.after_takeover` and nothing else.

**What is saved:** `script_result = 'voicemail_left'` (a fax: `unanswered`);
`answered_by`, Twilio's verdict; and the outcome `voicemail` - only when the verdict
took the call over (`TAKEN_BY_VERDICT_SQL`, `db/calls.ts`). A "machine" the call
ignored - a person Twilio got wrong - stays `answered`. **A transfer does not check
for a machine itself:** a verdict acted on hands the call to the message, and one the
call ignored is a person's, whose yes must ring.

**A list customer's call** (`CALL-LISTS.md`, "The call", C16) leaves its list's
voicemail line - on the customer's last try, its last voicemail line, which promises
no other call - filled for them (`listSaid`, `listCallSpeech`'s `lastTry`) and said in
its bucket's voice through `voicemailTwiml`. The same `onVerdict` decides. A list call
has no turns, so nothing is an answer but a key: a machine with no beep gets the
voicemail too - a person listening in silence may hear it, and is called the next
calling day, accepted. A 1 is a key pressed (`calls.key_pressed`): a verdict after it
carries on.

**The goodbye waits for the verdict.** The keys take about 33 seconds - a pause, the
message, the ask twice with 8 seconds after each - and Twilio listens up to 25 on a
list call ("How a call is placed"). At the second silence the goodbye would end the
call before a late verdict, so a machine would get no voicemail. Instead
(`afterSilence`, `core/list-lines.ts`; `listCallVerdict`, `db/auto-calls.ts`):

| Twilio's verdict at the second silence | What the call does |
|---|---|
| None yet | A silent wait - a keys-only `<Gather>`, 3 seconds (`LIST_WAIT_SECONDS`, `listWaitTwiml`), back to `/auto/list-key` with `ask=wait` - up to 3 times (`LIST_WAITS_FOR_VERDICT`), then the goodbye |
| A machine or a fax, its voicemail or hang-up not yet begun - `/auto/amd` writes `answered_by` before it replaces the call | The same wait, up to 10 times (`LIST_WAITS_FOR_TAKEOVER`): the voicemail takes the call meanwhile |
| A person, or not sure | The goodbye, kept `no_response` |
| The voicemail has the call | Nothing |

A 1 during a wait is put through as any 1 is; any other key counts as silence.

### The sections that moved

Code comments quote this doc's sections by name. Those that moved are now:

| Section | Now in |
|---|---|
| "The script", "Understanding an answer", "When the call listens", "How fast", "What the call does after each answer", "On a live call" | [`AUTO-CALL-SCRIPT.md`](AUTO-CALL-SCRIPT.md), kept as the record of the script B54 removed |
| "Who is free", "The "Taking calls" switch", "Letting a transfer ring out turns it off", "The transfer", "The hold line", "The next person who comes free gets the waiting lead", "A lead calling back" | [`AUTO-CALL-TRANSFER.md`](AUTO-CALL-TRANSFER.md) |
| "Tracker", the tickets T0 to T29 | [`auto-call-tickets/`](auto-call-tickets/README.md) |
| "What is saved" | "Data", below |

## Rules

1. **One call per conversation**, an hour after its first text, and only while the
   lead has not replied by text or phone since it began, nobody holds the lead or has
   worked it since, its number is not blocked and the conversation is open. No second
   call for it, whatever happened on the first; a person back for a new bucket is
   called for that one (B17).
2. **Only inside the calling hours** - 11:00 to 17:00 America/Phoenix, Monday to
   Friday, from `settings`. A lead whose hour ends outside them is called at the
   start of the next, before newer leads.
3. **Never more calls than the people free can take** - five for each person free,
   less the calls going - and none while a lead is on hold, nobody is free, or
   Twilio is silent or refusing a lead's call; none of Seri's leads while she is on
   for no bucket whose calls are on, nor in a bucket of hers while OpenAI is down or
   that bucket's calls of hers keep falling back (B41) - list calls take that room,
   and a refused list call pauses the lists alone (C11).
4. **A Twilio refusal for our own account never spends a lead's call**; three such
   refusals do.
5. **Outside production only `AUTO_CALL_TEST_NUMBERS` are rung**, and only they are
   looked at.
6. **The row before Twilio, and Twilio once.** The call's row is written before
   Twilio is asked; a request is never repeated.
7. **Every webhook names its row in the address Twilio signs**; all of them answer
   404 while automated calls are off.
8. **A robot call is not an agent's work.** It does not make a lead Working and does
   not answer a missed call - until an agent takes the transfer.
9. **Nothing is overwritten.** A call's result is saved once; every action is an
   `activity_log` row (`AUDIT.md`).
10. **Every call is Seri's** (B54): a bucket's leads are called only with its Calls
    switch on - hers since B58 - a pack and her key. A call she cannot take, or fails on, ends with a
    goodbye and a call back due now - never a fixed script.
11. **The beep decides** on a machine; a key pressed, or a transfer taken, always
    means a person ("Voicemail").

## Data

Nothing is overwritten (`AUDIT.md`). The columns are in `SCHEMA.md`.

| What | Where |
|---|---|
| The call | `calls`, with `direction = 'automated'` - a lead's, or a list customer's (`CALL-LISTS.md`), never both (`calls_one_party`, 048); `conversation_id`, the conversation a lead's call was placed for (B15) - a list call has none; `agent_id` empty until someone takes a transfer; `held_at`, when it went on hold; `outcome` is `voicemail` only when Twilio's verdict took the call over ("Voicemail") |
| How it ended | `calls.script_result`: `transferred`, `transfer_missed`, `link_sent`, `not_interested`, `opted_out`, `no_response`, `voicemail_left`, `hung_up`, `unanswered`; `not_placed`, a call Twilio never placed for our account's reasons - not the lead's call ("When Twilio refuses"); and `callback_booked` - a call back she booked, or one booked because she could not take the call or failed (`AI-AGENT.md`) |
| What the lead said | `call_ai_turns`, her conversation (`AI-AGENT.md`, "Data"). A past robot call's answers stay in `call_answers`, which nothing writes since B54 |
| What a call says outside her words | Its bucket's call lines: `buckets`' voice, stop words and line, voicemail, link text, hold, place-in-line and busy lines (B50, B53) |
| The robot's old script | `call_scripts`, `call_steps`, `call_choices` - every script switched off by migration 040 and read by no call; kept as the record behind past calls' answers (`AUTO-CALL-SCRIPT.md`) |
| Which buckets | `buckets.calls_on`, each bucket's switch, and `calls_since`, when it was last switched on ("A bucket's switch", B34) |
| When it calls | `settings`: `auto_call_hours_start` 11:00, `auto_call_hours_end` 17:00, `auto_call_time_zone` America/Phoenix, `auto_call_days` mon,tue,wed,thu,fri, `auto_call_wait_minutes` 60, `auto_call_calls_per_person` 5 - and the call's own: `auto_call_ring_seconds` 25, `auto_call_hold_max_minutes` 10, `auto_call_offer_ring_seconds` 20. Written by the worker: `auto_calls_on` and `auto_calls_since` ("Leads already waiting") |
| The link text | `messages`, like every text |
| Who is free | `users.taking_calls`, `taking_calls_at`, `taking_calls_why`, `ringable_until` (`AUTO-CALL-TRANSFER.md`) |
| Each ring from hold | `call_offers` - written once, ended once, never removed (`AUTO-CALL-TRANSFER.md`) |
| Every action | `activity_log` - `call.started`, `call.refused`, `call.ended`, `auto_calls.switched_on`, `bucket.switched` and the rest (`AUDIT.md`); the log lines, `auto_call.*` (`LOGGING.md`) |

## Code

| File | What it does |
|---|---|
| `backend/src/worker/auto-calls.ts` | One look of the robot's: close calls that never reached Twilio, inside the hours only, the room, the leads due, each asked again and placed (`dialDueLeads`); nothing in a bucket held back for Seri |
| `backend/src/worker/index.ts` | Runs the look last on each tick; records the switch-on at start (`recordAutoCallsSwitch`); logs each stop once |
| `backend/src/db/auto-dial.ts` | `leadsToCall`, `stillDue` - each due call with its conversation, by that conversation's rules (B17), in a bucket that places calls (`callableBucketSql`, B34, B54); `dialRoom`, `closeUnplacedCalls`, `withDialLock`, `recordAutoCallsSwitch`, `autoCallsSince` |
| `backend/src/db/buckets.ts` | A bucket's switch: `switchCalls`, `listBuckets`; `conversationCallsOnSql`, read under the lead's lock (B34) |
| `backend/src/cli/bucket.ts`, `backend/src/core/bucket-args.ts` | `npm run bucket -- calls <key> on\|off` and its arguments (B34); the same command's `group`, a bucket's EZ Texting group, is `BUCKETS.md`'s (B21) |
| `backend/src/db/lead-state.ts` | The rules' parts the look shares: `workedSinceSql`, `sinceConversationSql`, `isNewestConversationSql` |
| `backend/src/core/auto-dial.ts` | Pure: `insideCallHours`, `callsToPlace`, `listRoom`, `refusedForTheNumber`, `UNDER_WAY_MINUTES`, `NOT_PLACED_LIMIT`; `DueCall`, a lead and the conversation its call is for |
| `backend/src/worker/place-auto-call.ts` | `placeAutoCall` - the row, then Twilio, then its answer; whose refusal it is |
| `backend/src/db/auto-calls.ts` | The call in the database: `startAutomatedCall`, `linkAutomatedCall`, `failAutomatedCall`, `settleAutomatedCall` - each settling a list call's try in its transaction (`db/list-tries.ts`, C16) - `automatedCallUsedSql`; her result and voicemail's - `keepCallResult`, `actOnVerdict`, `takenByVerdict`, a list call's `listCallVerdict` - and the transfer's writes (`AUTO-CALL-TRANSFER.md`) |
| `backend/src/db/call-script.ts` | The call's bucket's lines (`loadCallLines`) and the settings a call reads: `readCallHours`, `readCallsPerPerson`, `readRingSeconds`, `readHoldMaxSeconds`, `readOfferRingSeconds` |
| `backend/src/core/call-script.ts` | Pure: the lines (`CallLines`), the results (`CallResult`), the transfer's plan; voicemail's `machineVerdict`, `onVerdict`, `voicemailLine`, `spokenNumber` |
| `backend/src/db/calls.ts` | `TAKEN_BY_VERDICT_SQL`, `recordAnsweredBy` |
| `backend/src/integrations/twilio-calls.ts` | The only file that asks Twilio to ring a phone - once, never retried (`automatedCallRequest`; a list call's `LIST_AMD_TIMEOUT_SECONDS`); and redirects or reads a live call |
| `backend/src/integrations/twilio.ts` | Every TwiML - `voicemailTwiml` among them - and the webhook paths (`AUTO_ANSWER_PATH` and the rest) |
| `backend/src/api/twilio-webhooks.ts` | The `/auto/*` webhooks, answered only while automated calls are on |
| `backend/src/auto-calls-settings.ts` | Reads `AUTO_CALLS` and `AUTO_CALL_TEST_NUMBERS` (`readAutoCalls`, `readAutoCallTestNumbers`, `mayRing`) - the variables are `ENVIRONMENT.md`'s |
| `backend/src/api/index.ts` | Automated calls count as on only with calling set up too (`deps.autoCalls`); starts the hold watcher |
| `backend/scripts/dev-auto-call.ts` | Local testing only: `npm run dev:auto-call`, with `--again` and `--unblock`; `scripts/dev-phone.ts` reads the number |
| `backend/scripts/dev-call-back.ts` | Local testing only: `npm run dev:call-back`, Seri's next-day call to one phone now - the clock stood in (F29) |
| `backend/scripts/robot-call.ts` | For checks and dev scripts: `startRobotCall`, a lead's call for its newest conversation, and `newestConversationId` |

## Tests

| What | Where |
|---|---|
| Who is picked and when: the wait, the hours and days in the zone, held, worked, Closed, blocked, replied, rang us, already called, the order - new first, fewest `not_placed`, oldest; the room, the lock, closing calls that never reached Twilio; the leads already waiting; the pause after a refusal; the setting read every look; a call still due, for its newest conversation (B15); a person back for a new bucket - called for it whatever happened in the first (Closed as sold, worked, a reply, a robot call, three `not_placed`), not once a reply, a call, work, a hold, its call or three `not_placed` came in it, nor for an older conversation left open; new by when it began, its 30 days counted from it (B17); a bucket's calls off - none of its leads, nor asked again - or on with no pack - none, an old robot script active or not (B54, B58); switched on later - its backlog after every bucket's new leads, its new ones among them, the later of its start and the app's counting; the room's calls on and callable with every mix of switches (B34) | `scripts/auto-dial-live-check.ts` |
| Placing one call: the row, every refusal, linking, failing, two placements racing for one conversation; refused for the number or for our account; used after three `not_placed`; the row's conversation - the one it is for, an earlier one when named, another lead's refused, none refused, none needed on an agent's call, one per conversation and a `not_placed` one not counting (B15); one per lead gone, a person's second call for a new conversation, and none more (B17); `bucket_off` - a new bucket's start, and a switch made after the dialler looked - recorded, no row; off said before no caller, blocked before off (B34); off with Seri's calls - the one switch - `bucket_off`, a bucket with no pack `no_caller` (B58) | `scripts/auto-calls-live-check.ts` |
| 034 over 033's shape: antibiotics on from `auto_calls_since` to the millisecond, any other bucket off; a missing start or one the code cannot read - none, the deploy not stopped; nothing else changed (B34) | `scripts/calls-switch-upgrade-check.ts` |
| Migration 044: a bucket's calls switch and Seri's joined - on only where both were, each bucket's two kept in the log, `calls_since` as it was (B58) | `scripts/one-calls-switch-upgrade-check.ts` |
| A bucket's switch recorded: once, with the start it replaced, nothing for no change or no bucket, two at once taking turns, the website's actor (B34) | `scripts/activity-live-check.ts` |
| 030 over calls in 029's shape: each automated call the conversation it was placed in - one, two, two begun at once - agent and incoming calls none, nothing else changed; stopping on a call older than every conversation; the code before 030 placing a call while it deploys; then 031: one per lead gone, a call for a lead's other conversation accepted, a second for one refused | `scripts/calls-upgrade-check.ts` |
| How long a look takes at 50,000 leads | `npm run speed` (`TESTING.md`, "The speed check") |
| The hours, the days, malformed settings; the room; whose refusal it is | `src/core/auto-dial.test.ts`, `src/db/call-hours.test.ts`, `src/db/calls-per-person.test.ts` |
| A look's order and stops - every bucket's calls off its own (B34); a bucket of Seri's held back, the others called, each hold logged once (B41); the placing path; each call placed for the conversation it is due for when asked again, and the row told it (B15) | `src/worker/auto-calls.test.ts`, `src/worker/place-auto-call.test.ts` |
| The `bucket` command's arguments | `src/core/bucket-args.test.ts` |
| What Twilio is asked for; no retry | `src/integrations/twilio-calls.test.ts` |
| The webhooks: signed, unsigned, another row's, 404 off; `/auto/answer` when Seri cannot take the call - the goodbye and the call back (B54); after a takeover | `src/api/__tests__/auto-call-webhooks.test.ts` |
| Voicemail: the verdict read, the rule, the message's words and its TwiML | `src/core/call-script.test.ts`, `src/integrations/twilio.test.ts` |
| Voicemail on a real row: each branch, a result kept during a takeover waiting, two verdicts at once; an automated call `voicemail` only when taken over | `scripts/auto-calls-live-check.ts`, `scripts/calls-live-check.ts` |
| Admin > Leads' Call column, Not called - the newest conversation's call, a person called in both conversations showing the second (B16, B17); the call settings on Admin > Configuration; not on the timeline when `not_placed` | `scripts/admin-leads-live-check.ts`, `scripts/admin-live-check.ts`, `scripts/timeline-live-check.ts` |
| The whole path: automated calls on, leads who never replied called and their calls ending each way with Seri - Twilio stubbed at its HTTP boundary and its webhooks posted signed | `npm run e2e` (`scripts/end-to-end.ts`; `TESTING.md`) |

The transfer's own tests are in its doc; Seri's in hers.

## Not done

- **A second call for one conversation.** One each; a second try may come later,
  when Jeel says, or if the client asks for one.
- **A day-3 reminder text** for leads still silent - a separate task once calling is
  stable, if the client agrees.
- **Calling in each lead's own time zone.** The hours are Arizona's for every lead.
- **Email.** The app only texts.

## Decisions

| Decision | By | Date |
|---|---|---|
| Call the leads who never answer the texts, quickly, by an automated call between 11am and 5pm with a short script, and pass a "yes" to a live agent | Client | 2026-10-13 |
| Build it in two stages: a scripted call that follows the client's script word for word first; an AI agent later | Client | 2026-10-14 |
| A lead is called 1 hour after the first text, if they have not replied | Jeel | 2026-10-15 |
| A day-3 reminder text for leads still silent is a separate task, once calling is stable, if the client agrees | Jeel | 2026-10-15 |
| The window is Arizona time, Monday to Friday | Jeel | 2026-10-17 |
| One call per lead - no second try for now: a lead who does not pick up still has the first text, and the voicemail asks them to call back | Jeel | 2026-10-17 |
| The leads already waiting at the switch-on are called too - "whatever is in awaiting answer stage gets called" - after new leads, with nothing started or stopped by hand | Jeel | 2026-10-29 |
| A Twilio problem with our own account must not use up a lead's call - fixed before the deploy | Jeel | 2026-10-29 |
| Five calls at once for each person free, not one: most calls are not answered, or answered and not a "yes", so one each kept people waiting | Jeel | 2026-11-02 |
| Seri, the AI agent, runs the whole call from the start when switched on, with this script as her backup - in place of taking over only when a lead says something outside the script. The backup replaced on 2026-12-02, below | Jeel | 2026-11-11 |
| A person back for a new bucket counts as a new lead, with its own robot call: one call per conversation, and "worked" counted from when it began (`BUCKETS.md`, decision 4) | Jeel | 2026-11-27 |
| The beep decides: a beep after an answer is the greeting talking; a machine with no beep after an answer is a person | Jeel | 2026-10-23 |
| No robot script in any bucket, antibiotics included - a second way of making the same call: every call is Seri's; with her off for a bucket none of its leads is called; when she cannot take a call or fails, a goodbye and a call back due now. Replaces the script as her backup (2026-11-11) and antibiotics keeping it (2026-11-27, `BUCKETS.md`) | Jeel | 2026-12-02 |

The old script's decisions stay in `AUTO-CALL-SCRIPT.md`; who is rung, the switch
and the hold line are in `AUTO-CALL-TRANSFER.md`.

## History

- 2026-12-29 · `/auto/answer` reads the switch on her own call only; with every bucket's calls off her next-day calls still take the room (F48) · docs read against the code
- 2026-12-28 · Her next-day calls go whatever any bucket's calls switch: their room whenever she takes calls, her health asked for every bucket with a pack, the due read and `startCallBack` never reading the switch · F48
- 2026-12-28 · A bucket's calls off stops its leads' calls and her next-day calls, never her answering a call to us · F47
- 2026-12-27 · `dev:call-back`: Seri's next-day call to one phone now, for a walk · F29
- 2026-12-27 · The next-day call's voicemail: the person's name, the day they called, no offer (066) · F28
- 2026-12-27 · The next-day call placed first in each look, in the same room; never a list customer's try · F26
- 2026-12-27 · The next-day call: who is due it and from when (065) · F25
- 2026-12-27 · A call's end: her transfer taken by nobody, with nothing booked, is `transfer_missed` · F23
- 2026-12-27 · The room counts a call to us Seri is on as a call under way · F18
- 2026-12-26 · A lead is called only with a permission to be called; `no_permission`, a refusal · F04
- 2026-12-17 · What stops only Seri's leads and what stops the lists (C11); one Calls switch (B58); `ai_agent` gone from `settings` (045); `NOT_PLACED_LIMIT` and `listRoom` where the code has them · audit
- 2026-12-15 · "The call's webhooks": a list customer's 2 - the form-sent line, then the form's text · C17
- 2026-12-15 · "Voicemail": a list call's voicemail line, its shorter machine detection and the wait before its goodbye; "When Twilio refuses" and `/auto/status`: a list call's try settled with its end · C16
- 2026-12-15 · "The call's webhooks": `/auto/list-answer` and `/auto/list-key`, a list customer's answer and key; a list call's 1 makes the machine verdict carry on · C15
- 2026-12-15 · "How a call is placed": a list customer's call, through `placeListCall` and `startListCall` · C12
- 2026-12-15 · "Traffic": the room no longer depends on Seri - her stops keep her leads out and leave it to the call lists, after her leads; a refused list call pauses the lists only · C11
- 2026-12-15 · "Traffic": a list call takes a place in the room and holds it on hold; a list call refused does not pause Seri · C05
- 2026-12-15 · "Data": a robot call is a lead's or a list customer's (048); a list call has no conversation · C02
- 2026-12-06 · One switch for a bucket's calls, Seri's too: her own joined into it by migration 044, on only where both were; the dialler and `startAutomatedCall` read it with the bucket's pack (`SERI_CALLS_BUCKET_SQL`); on refused without her key or a pack by the command as by the website · B58
- 2026-12-04 · A bucket's calls switch also on Admin > Configuration's Calls card, refused on for a bucket with no knowledge pack · B32
- 2026-12-02 · Every call Seri's, the robot's script removed: a bucket is called only with Seri on for it (`callableBucketSql`, `no_caller`); `/auto/answer` connects every call to her, and one she cannot take gets the goodbye and a call back due now (`auto_call.seri_unavailable`); her failing, the same, never the script; `/auto/gather` gone, so eight webhooks; the ring says only "said yes"; Admin > Configuration shows the call lines and no confidence; "Voicemail" back here from `AUTO-CALL-SCRIPT.md`, its middle column what the lead said to Seri; OpenAI down holds every bucket called, all hers, so nothing is placed. Untrue since: the call said "a short script", the script her backup, "the script needs no OpenAI", a bucket with a script callable with her off, and `CALLABLE_BUCKET_SQL`, `CALLABLE_FLOWS_SQL` - `callableBucketSql`, `callableFlowsSql` in the code · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · The `bucket` command, switching on a bucket with no robot script, says its calls are Seri's or, with her off, that none is placed until she is on - it said none until it had a script, wrong since B53 · B44
- 2026-12-02 · OpenAI down, or a bucket's calls of Seri's falling back, holds back only her buckets - or that one - not every call; each hold logged with its bucket · B41
- 2026-12-02 · Seri's switch per bucket: a bucket with no script is called only with her on for it, and an answered call is hers only when its own bucket's switch is on · B35
- 2026-11-30 · Seri counts as someone to answer only for a bucket with a knowledge pack - the dialler and the lock (`no_caller`) · B36
- 2026-11-30 · A bucket with no script is called when Seri is on: callable is calls on, and Seri on or a script (`callableBucketSql`); the room's `callable`, the stop and the refusal `no_caller` in place of `no_script`. Seri's switch read once a look and passed to the room, the leads due, each lead asked again and the lock · B53
- 2026-11-30 · Seri on standing for a script is B53's, not B50's: her transfer's lines and her backup are still the script's · B50
- 2026-11-30 · Each bucket's robot calls switched on and off on their own (`npm run bucket -- calls <key> on|off`, migration 034, antibiotics on): the dialler calls only a bucket switched on with a script, and the call is refused again under the lead's lock (`bucket_off`); a bucket switched on later has its backlog called after every bucket's new leads; every bucket off is its own quiet stop, `calls_off`. Built differently: Seri on does not yet make a bucket with no script callable - she still needs it - B50 adds that · B34
- 2026-11-30 · Each call speaks its own bucket's script, and is not placed when its bucket has none (`no_script`) · B18
- 2026-11-30 · The robot calls a person once for each conversation: whether it is due - worked, a reply, a call from them, its robot call, three `not_placed`, its 30 days - is that conversation's, so a person back for a new bucket gets that bucket's call; new first by when the conversation began. Migration 031 drops one call per lead. Built beyond the ticket: the look reads the open conversations, not every lead - 1.0 ms at 50,000 leads, 4.7 before, dev and the branch on the same database · B17
- 2026-11-29 · What a robot call did is read against its own conversation: its answers stop only that conversation's questions, Admin > Leads' Call column is the newest conversation's call, and the timeline names its bucket. A stop said on it and a missed "yes" stay the person's · B16
- 2026-11-29 · Each robot call names the conversation it is for: `leadsToCall` and `stillDue` return it with the lead, `startAutomatedCall` writes it (migration 030). Built differently: a trigger gives a call the old code writes without one its lead's newest, so the old code still runs while 030 deploys; the foreign key is on the conversation and the lead together · B15
- 2026-11-27 · Rewritten to the area template and split by topic: the script and
  voicemail to `AUTO-CALL-SCRIPT.md`; who is free, the transfer, the hold line and a
  lead calling back to `AUTO-CALL-TRANSFER.md`; the tracker and its 35 tickets to
  `auto-call-tickets/` (W1 and W2, not calling work, to `AGENT-WORKSPACE.md` and
  `STATE-MACHINE.md`); the decisions into one table. The Status line said "Being
  built", the Stage 2 row said Seri was not deployed, and the intro said calling
  ships with `AUTO_CALLS` off - all three out of date · docs to the standard ·
  D32-D37
- 2026-11-24 · Seri deployed to production with her switch off; the switch is on
  Admin > Configuration > Calls, beside the robot's settings · A22, PR #31
- 2026-11-23 · A call Twilio would not place for any reason but the lead's own number
  is `not_placed`, not `unanswered` - the doc still said `unanswered` for every
  refusal; the dial order's fewest-`not_placed` step written under "When a lead is
  called" · review R11
- 2026-11-22 · The worker says once, at start, how many `AUTO_CALL_TEST_NUMBERS`
  entries it ignored (review M25); `dev:auto-call` checks the number against them
  before it writes anything (M34); a call whose end never reached us is ended from
  Twilio's own record 15 minutes on (`api/left-open.ts`, `TWILIO.md`) · review
- 2026-11-12 · With Seri on, the robot places nothing while OpenAI does not answer,
  or for 15 minutes after her last three calls fell back; `/auto/answer` connects an
  answered call to her and `/auto/ai-after` carries out her part · A13, A14, A17
- 2026-11-11 · Stage 2 became its own phase: Seri runs the whole call from the start
  when switched on, the script her backup - it had been agreed that an AI agent
  would take over inside the call only when the lead said something outside the
  script, from the "not understood" branch · `AI-AGENT.md`
- 2026-11-02 · Five calls at once for each person free, a setting
  (`auto_call_calls_per_person`, migration 021) - one until then: about 200 robot
  calls on production that day put 3 leads through to a person · T29, PR #29
- 2026-10-30 · On `main` with migrations 014 to 020, deployed and switched on in
  production. Until then every calling ticket was merged and deployed with
  `AUTO_CALLS` off - the header switch, group rings, the call-back change and the
  dialler all hang on it; deployed with it off, Admin > Leads' Call column was empty
  and the Calls tab said Off. W1 and W2 changed production once deployed: W2's lead
  who has rung us gets no automated reply to their next text · T26
- 2026-10-29 · A Twilio refusal for our own account no longer uses up a lead's call:
  `not_placed`, a 15-minute pause, used after three; migration 014 changed in place,
  as production had not run it. Before, every lead tried during an account problem
  would have lost its one call · T28
- 2026-10-29 · The leads already waiting at the switch-on are called, after new
  leads - about 562 leads were awaiting a reply on production. First built the same
  day as a command run by hand on the server, with a setting for each switch-on;
  replaced before release, at Jeel's word - no manual start or stop. Nothing else
  changed: the room, the hours, and every rule a lead is called by · T27
- 2026-10-27 · Every path heard on a real phone, calls 66 to 85 · T26
- 2026-10-25 · T0 to T25 done: every doc read against the code; `npm run e2e` runs
  three robot calls · T25
- 2026-10-24 · The robot places its calls by itself. After an independent review the
  same day: an old hold no longer stops it, and the watcher ends such a call from
  Twilio's record; Twilio's reports not reaching us stop it, said once; each lead is
  asked again before its call; each switch-on starts afresh and is recorded (the
  backlog left out - reversed by T27); no script active means nothing placed, said
  once; a late webhook cannot run the script on a closed row; a lock that could not
  be let go is thrown away; only the last 30 days of leads are looked at · T20
- 2026-10-23 · `dev:auto-call` gives a test lead with no text conversation one,
  nothing texted. Before, the fresh lead had none, and the queue - which reads each
  lead's newest conversation - left it out even while an agent held it after a
  transfer (found on T17's real calls). Checked on a scratch database: given once,
  not again; the retry takes neither lead; the queue lists the one held
- 2026-10-18 · The server places one call on the dev number, and the webhooks name
  the call's row (T12); a robot call can be saved and is never taken for an agent's
  work (T4, migration 014)
- 2026-10-18 · To tell the client: called 1 hour after the first text, Arizona time,
  Monday to Friday; one call per lead; no email; the opening no longer says "This is
  an automated call" (they were told on 2026-10-14 it would) and now says the offer
  before asking, and the voice is a more natural one
- 2026-10-17 · Nothing left to confirm with the client before building
- 2026-10-15 · Planned, and this doc written as the agreed design and the tracker
  for building it; development on the second Twilio number the client added on
  the same account (T3), never production's
- 2026-10-13 · The client asked for the leads who never answer the texts to be called
