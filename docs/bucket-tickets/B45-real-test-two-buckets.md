# B45 · Every path on the test account

**Goal:** every path of Part 1 is walked for real - on the EZ Texting test account with
two groups and on the dev number - before production.

**Why:** the e2e stubs EZ Texting, Twilio and OpenAI at their edges; T26 and A34 found
what only real phones show.

**Depends on:** B43 · **Size:** M · **Status:** Done 2026-12-06 · **Deploy note:** none.

## Build

A checklist in this ticket, each line ticked with its date and what was seen, on the
test account (groups `weightloss` and a second test group) and the dev number,
(480) 530-8582 - **never production's** (CLAUDE.md). It is walked in the order of
the table below. The local database is at 024, as production's is (2026-12-04), so
the first two lines are a rehearsal of B46's deploy.

### The account is production's too

The EZ Texting account behind the local credentials also holds production's
Antibiotics group and production's webhook subscription, and its 200 requests a
minute are production's as well (`EZTEXTING-API.md`, "Rate limit"). So:

| Care | How |
|---|---|
| The local app reads only the test groups | `EZT_GROUP=weightloss` and `EZT_SOURCE=WebInterface`: antibiotics' group locally is `weightloss`, and only contacts added by hand are read - never a partner's (source `API`), never the Antibiotics group |
| No loop, no 429 | A few requests a cycle; the switch-over at most 25 moves a cycle; each look by hand one request |
| Who would be texted is known before the worker starts | One read of `weightloss`. The local checkpoint is 2026-10-06, so a contact added to the group by hand since then is one the old read never saw - taken in and texted by the switch-over (`POLLER.md`, "The switch-over"). Anyone there who is not one of our phones stops the walk |
| Replies reach production too | A subscription covers the whole account (`EZTEXTING-API.md`, "Subscriptions"). Production ignores a number it holds no lead for, but writes a STOP to its `dnc_list` and a START lifts it (`WEBHOOKS.md`, "Replies from numbers we hold no lead for") - so the STOP is the last line, and START follows it |
| The tunnel's subscription goes when testing stops | Registered at the start of a session, deleted at its end (`RUNNING.md`, "Receiving real replies locally") |
| Calls on the dev number only | `TWILIO_PHONE_NUMBER` checked before `dev:twilio:configure`, `--dry-run` first (`TWILIO-SETUP.md`, "Testing locally, on the dev number"); Seri locally rings only `AUTO_CALL_TEST_NUMBERS` |
| No call before the calls lines | Antibiotics' calls switched off before the worker first starts (`dev:bucket -- calls antibiotics off`), on again at line 12 |
| Nothing lost locally | The local database dumped before line 1, so the rehearsal can be run again |

### The checklist

| # | Path | How | As it should be |
|---|---|---|---|
| 1 | The deploy, rehearsed | Images built from `dev`; `migrate` on the 024 database, then `up` - `DEPLOY.md`'s order | 025-043 applied; the worker's first cycle fills antibiotics' group from `EZT_GROUP` (`bucket.group_set`, `via: 'environment'`); health ok |
| 2 | The switch-over on a group holding old contacts | The worker's first cycles | Everyone from before moved to "weightloss - In app", which the app made; nobody texted - no outbound row, nothing on a phone; `bucket.switched_over` holding the old checkpoint |
| 3 | A second bucket | A test group made on the account (one request, 16 characters at most); a local test bucket, each of its lines starting "B45 test: ", a flow of one question, its group set by `dev:bucket -- group`, texts on | Health's groups check ok, for both |
| 4 | A new contact | The phone added to `weightloss` in the dashboard | The first question; the contact moved to "weightloss - In app" |
| 5 | The same phone in the second group while the first is open | The phone added to the test group | Held - no text; "Needs review · 2 buckets" in the queue and under Needs review on Admin > Leads; picked up - the tag gone |
| 6 | After the first finishes, the second starts | The first bucket's questions answered through | The test bucket's question |
| 7 | Closed as Sold, then the other group | Closed as Sold; the phone added to the other group | Starts |
| 8 | Closed as Wrong number, then the other group | Closed as Wrong number; the phone added to the other group | Nothing - no conversation, no text |
| 9 | The texts switch, from Admin | The test bucket's texts off on Admin > Configuration; the phone added to its group; then on | Off: the phone waits in the group, untexted; on: taken in and texted |
| 10 | A group renamed on the account | The test group renamed in the dashboard | Followed: the bucket holds the new name and still reads it (`bucket.group_renamed`) |
| 11 | A group deleted on the account | The test bucket's in-app group deleted in the dashboard | Health degraded, naming it (`bucket.group_missing`) |
| 12 | A call per bucket | A tunnel, `dev:twilio:configure`; Seri and calls on for both; a lead of each due | Each call Seri's; each bucket's link text and voicemail. The test bucket on antibiotics' pack, the only one the app holds - each call taking its bucket's pack is the e2e's, with a test pack the script loads itself; a second real pack is heard on a phone in B49 (Jeel, 2026-12-04) |
| 13 | Seri failing on a call | The api started with a refused OpenAI key for that call only, as A34's call 138 | The goodbye line (B51); the lead first in the agents' queue, its call back due now |
| 14 | Seri off for a bucket | Her switch off for one bucket | Nobody in it called |
| 15 | Seri on for one bucket only | Her switch on for one, off for the other | Her calls in the first; the other not called |
| 16 | A missed call per bucket | The phone calls the dev number; nobody takes it | Each bucket's spoken line and text |
| 17 | The calls and Seri switches, from Admin | Each switched off and on from Admin > Configuration | The next look follows each; each change in the activity log |
| 18 | A STOP in one bucket | STOP to one bucket's question; then START | Both buckets blocked; START lifts it, here and on production |

**After the last session:** the tunnel's subscription deleted, and the test group
and its in-app group deleted on the account. "weightloss - In app" stays: it is the
local antibiotics' in-app group from now on.

## Progress

| # | Date | What was seen | Found |
|---|---|---|---|
| Care | 2026-12-04 | The local database dumped. One look at `weightloss` (source `WebInterface`), three requests: nobody in it, so the switch-over could text nobody; "weightloss - In app" not on the account yet | - |
| 1 | 2026-12-04 | Images built from `dev`. `migrate` on the 024 database: 025-029 applied, then **030 stopped**, changing nothing - "42 automated call(s) found no conversation of their lead started at or before them" | Test leads from 2026-10-20 to 10-23, each made by `dev:auto-call --again` before B15 and called at once - 40 with no conversation at all, 2 with one only after the call. Not production's shape: the robot calls only a lead with a conversation, and the script refuses to run there. Repaired locally, below (Jeel, 2026-12-05), after a dry run on a copy of the dump |
| 1 | 2026-12-05 | After the repair, 030-043 applied. Antibiotics: texts on, calls on, Seri on with its pack, no group yet, `switched_over_at` empty - its switch-over to run. Its calls switched off by the command before any worker started. The test phone's lead holds an open conversation and an arrival not yet moved, so the switch-over would only move it | - |
| 1 | 2026-12-05 | The worker's first cycle: antibiotics' group filled from `EZT_GROUP` - `weightloss`, by its id - `bucket.group_set` with `via: 'environment'`; health ok, its groups check ok | - |
| 2 | 2026-12-05 | The test phone added to `weightloss` by hand (Jeel). The switch-over, one cycle of 0.9 s: "weightloss - In app" made (`bucket.in_app_group_created`); the phone - newer than the checkpoint, but held, its arrival unmoved - only moved, not taken in; 87 old arrivals settled; `bucket.switched_over` holding the checkpoint, 2026-10-06. **But the next cycle, 30 s later, texted the phone**: EZ Texting still listed it in `weightloss`, by the group's id; its arrival was moved and its conversation had just expired (the expiry ran after the switch-over), so it was taken in as a person returning - a new conversation, antibiotics' first question sent (EZ Texting id 323238117003), moved again. The cycles after it read nobody. The worker stopped | **A moved person read again as arriving.** The read takes anyone listed in the main group as an arrival, and EZ Texting listed the phone there 30 s after the move - why, the next row. In the switch-over, a contact from before that the app never held would be taken in as new and texted - what the switch-over exists to prevent. Fixed by [B56](B56-list-lags-behind-a-move.md), 2026-12-05. The phone's contact carries source `Outbound` - EZ Texting made it when the app first texted it, 2026-10-17 - so a read for `WebInterface` never saw it. `EZT_SOURCE=Outbound` in the local `.env` for this walk (Jeel), `WebInterface` again after it; one look with it listed the test phone alone. Not walked: a contact from before the checkpoint - none on the account - left to `switch-over-upgrade-check`. Beside it, the first cycle after weeks off expired 74 open conversations past their expiry and marked 17 transcripts waiting since November "timed out" - the worker's own rules, not Phase 8's; production's worker is never off that long |
| 2 | 2026-12-05 | Why, measured on the test group (Jeel), the worker stopped: a made-up contact, +1 480 555 0144, made in "b45 test"; "b45 test - In app" made the moment before the first move, as the switch-over made its group; `moveContact`'s own move; then the contact itself (`GET /v1/contacts/{phone}`) and the poller's own query on "b45 test", every 5 s - two moves out, one back between them. 77 requests in 3 min 20 s, never fewer than 170 of the minute's 200 left; nothing texted; the contact and the group deleted. **The contact itself was right at once after each move; the poller's query was not**: it listed the contact in "b45 test", its groups there "b45 test" alone, to the end of the 60 s watched after the first move, and for 40 s after the second - not listed from 45 s. A contact just made was listed at once. Again with ten made-up contacts, +1 480 555 0101 to 0110 (Jeel), all moved at once: each read alone showed all ten in "In app" at once and at 15 and 30 s, the list all ten still in "b45 test" - where the watch stopped, at its own floor of 120 requests left in the minute (113); 107 requests, everything deleted | **The contacts list lags behind a move by a minute or more** - its copy of the contact's groups is old - while the contact read alone is current, and the add and the remove both answer 200 with the number. So for a minute or two after a move, each read lists the person moved out as still in the main group: in the switch-over, the people from before it just moved taken in as new and texted; on any read, someone just taken in recorded as arriving again (`mid_flow`) - and someone whose questions already ended, a "2" to the first, started again and texted the first question again (`decideArrival`, rule 5). B20's read-back, seconds after its contact was made, saw the move and so did not show the lag. Fixed by [B56](B56-list-lags-behind-a-move.md): each person read alone before being taken in, the switch-over passing over for ten minutes whom it moved |
| 1, 2 | 2026-12-05 | **Walked again with B56**, from the dump: today's database dumped first; the 024 dump restored; `migrate` stopped at 030 as before, the same repair (42 rows), 030-043 applied; antibiotics' calls off by the command; one look at `weightloss`: nobody. The test phone added to `weightloss` by hand (Jeel), still in "weightloss - In app" - the look: it alone, newer than the checkpoint and held, so only moved. The worker's first cycle: the group from `EZT_GROUP` (`bucket.group_set`, `via: 'environment'`), "weightloss - In app" found by its name (`via: 'found'`); the switch-over moved the phone, settled 87, finished (`bucket.switched_over`). **The next read, 30 s later, listed it in `weightloss` again - `lagging: 1`, read alone and left alone**; again at 60 s; from 90 s the list had caught up. No text: no `sms.` line, no outbound row since the worker started; the phone's one conversation expired by the sweep, its one arrival moved | - |
| 3 | 2026-12-05 | "b45 test" made on the account - the list, then the create; the local bucket `b45test` - `seedBucket`, a flow of one question, every line starting "B45 test: ", antibiotics' pack; its group set by `dev:bucket -- group` (`bucket.group_set`, `via: 'command'`), its texts on by the command (`bucket.switched`). Health ok, the groups check ok for both. Its in-app group not made yet: it is made before its first move | - |
| 3 | 2026-12-05 | Again after the restore: the local bucket `b45test` made as before - id 2, one question, antibiotics' pack - reusing "b45 test", made by this walk that morning, once one look found it empty (three requests, no group made); its group set by `dev:bucket -- group`, its texts on by the command. Health's groups check ok for both; the poller check degraded only while the worker was stopped | - |
| 4 | 2026-12-05 | The test phone added to `weightloss` by hand (Jeel), its conversation expired. The read at 19:40:32 UTC: taken in as someone returning (`returned: 1`) - a new conversation, antibiotics' first question sent once (EZ Texting id 323256688003), moved to "weightloss - In app", its arrival marked moved. **The reads at 30, 60 and 90 s still listed it in `weightloss` - `lagging: 1` each, read alone and left alone**; from 2 min the list had caught up. One outbound row, one open conversation, one new arrival. The list stayed behind about two minutes this time, against 45 s to a minute that morning | - |
| 5 | 2026-12-05 | The test phone added to "b45 test" by hand (Jeel) while antibiotics' first question was open. The list showed the add a read late - not at 20:38:59 UTC, at 20:39:30. That read: **held** (`noted: 1`), an arrival in the test bucket with no conversation, nothing sent; moved to "b45 test - In app", made then (`bucket.in_app_group_created`); the next three reads listed it still - `lagging: 1`, nothing more written. In the queue: "Needs review · 2 buckets", under Antibiotics - its open conversation's bucket, as B27 and B28 built it, so not under the B45 test filter; after the Low rows, having no tier yet. Under Needs review on Admin > Leads. Picked up (Jeel): `lead.picked_up`, the row "Working", gone from Needs review | - |
| Care | 2026-12-05 | For lines 6 on, replies from the test phone: a `cloudflared` quick tunnel to the local api (ngrok is not signed in on this laptop), health ok through it; the account held its two permanent subscriptions, the client's Zapier one and production's - left alone; this session's registered, id `0b51920853e35ee35865bc307c4fe97be556decf2e69d2db2168f01ef3ef26cd`, **to be deleted when the session ends** | - |
| 6 | 2026-12-05 | Antibiotics' questions answered through from the test phone, through the tunnel (Jeel): each reply advanced it, the next question sent; completed at 21:01:20 UTC, score 75, HOT, its last text sent. The lead released from its page (`lead.released`), so no agent held it. The phone added to "b45 test" again (Jeel): the read at 21:12:31 took it in as returning (`returned: 1`) - a conversation in the test bucket, its arrival `started`, moved - and sent **the test bucket's question**, once: "B45 test: Hi there, want to hear about our test offer? ..." - "there", the contact having no first name | - |
| Care | 2026-12-05 | The session's tunnel stopped at 23:09:27 UTC with the session running it, line 7 not begun past its first step; its subscription, `0b51920853e35ee35865bc307c4fe97be556decf2e69d2db2168f01ef3ef26cd`, deleted at about 23:16 - seven minutes pointing at a host no longer ours, no text to the account between 21:14 and then. The account back to its two permanent subscriptions. The worker stopped. A tunnel and a subscription are made again for the next session | Running the tunnel in the background of the session that registers its subscription ties the two together: when the session ends, the tunnel goes and the subscription stays. The next session's is deleted before its session ends |
| Care | 2026-12-05 | Lines 7 on: a new quick tunnel, run apart from the session this time (`nohup`), so that a session ending leaves it up and its subscription never points at a host no longer ours - stopped by hand at the end; health ok through it. The account held its two permanent subscriptions; this one registered, id `0ace626c5348bd8d0c4f8d2fbf573e6aa64b4779085303781ef57a951060e06c`, **to be deleted, and the tunnel stopped, when testing stops** | - |
| 7 | 2026-12-05 | The test bucket's question answered "1" through the tunnel - completed. Closed from the website (Jeel), first with the reason Not interested by mistake (23:18 UTC), then picked up from the lead's page - a closed lead is out of the queue - and **Closed as Sold** (23:53), both outcomes kept, each naming the test bucket's conversation, the lead released by each. The phone added to `weightloss` (Jeel): the read at 23:56:12, the add a read or two late, took it in as returning (`returned: 1`) - a new antibiotics conversation, its arrival `started`, moved - and sent antibiotics' first question, once. **Starts** | - |
| 8 | 2026-12-05 | Picked up from the lead's page and **Closed as Wrong number** (Jeel, 23:57:04 UTC), naming antibiotics' open conversation, the lead released. The phone added to "b45 test" (Jeel): the read at 23:59:17 recorded an arrival `wrong_number` (`noted: 1`) and moved it - **nothing**: no conversation, no text. Between the two, antibiotics' reads left alone the phone line 7 had moved, the list a few reads behind (`lagging: 1`) | - |
| 9 | 2026-12-06 | First, so the phone could start in the test bucket: Closed as Sold again (00:00:42 UTC) - the newest outcome is the one read, so the wrong number no longer in force, kept on record - and antibiotics' questions answered "2", "2" (completed, `wants_contact`). **Off**: the test bucket's texts switched off on Admin > Configuration (Jeel; `bucket.switched`, `via: 'website'`, 00:01:14); the phone added to "b45 test" - in it, read alone - and the bucket not read at all, so it waited, untexted. **On** (00:04:47): the next read, 8 s later, took it in (`returned: 1`), a test-bucket conversation, its question sent once, moved | - |
| 10 | 2026-12-06 | "b45 test" renamed "b45 renamed" in the dashboard, on its Contact Groups tab (Jeel). The worker's next look, 00:07:59 UTC: `bucket.group_renamed`, in the log and the activity log, from "b45 test" to "b45 renamed", the group's id unchanged; the bucket holds the new name. Its next read, 00:08:30, read it by that name, whole, nothing failed. Health ok, the groups check ok for both; its in-app group still "b45 test - In app", held by its id | - |
| 11 | 2026-12-06 | "b45 test - In app" deleted in the dashboard (Jeel). The worker's next look, 00:09:31 UTC: `bucket.group_missing`, `which: 'in_app'`, in the log and the activity log with the group's name and id; the bucket's in-app group marked missing since then. **Health degraded**, its groups check naming it: "B45 test: its group "b45 test - In app" is gone from EZ Texting." | - |
| Care | 2026-12-06 | For the calls lines on a Saturday evening (Jeel): the local calling hours copied first - `auto_call_days` mon,tue,wed,thu,fri, `auto_call_hours_start` 11:00, `auto_call_hours_end` 17:00, `auto_call_time_zone` America/Phoenix - then set to every day, 00:00 to 23:59, as the e2e sets its own database's. **Put back to the copy when the calls lines end.** Local only; production's hours untouched | - |
| Care | 2026-12-06 | Line 12's first call without the hour's wait (Jeel): the test bucket's open conversation's `question_sent_at` moved back 61 minutes on the local database, from 00:04:55.0616 UTC - the same time its question's outbound message keeps, 00:04:54. Local only | - |
| Care | 2026-12-06 | For line 12's second call (Jeel): the test bucket's conversation, its questions stopped by the call (`STATE-MACHINE.md`, rule 2d), would hold any new bucket until it expired on 2026-12-13 00:04:55 UTC. Its `expires_at` set to now on the local database, for the worker's own expiry sweep to expire it as on its seventh day. Local only | - |
| 12 | 2026-12-06 | `PUBLIC_URL` set to the session's tunnel in the local `.env`, nothing else changed; api and worker recreated - the api then killed for memory by a dev command run in it as it started, started again (`RUNNING.md`, "When it goes wrong"). `TWILIO_PHONE_NUMBER` checked as the dev number, then `dev:twilio:configure` dry run and run: the dev TwiML App and +1 480 530 8582 pointed at the tunnel, nothing of production's. Seri and calls on for the test bucket, calls on for antibiotics, by the commands. No call until someone took calls - the dialler places calls only with someone free to take a transfer; "Taking calls" on (Jeel). **Test bucket** (its question's time moved back, above): Seri's call placed 00:34:16 UTC, a person (`answeredBy: human`), her pack antibiotics', ended `send_link`, the **test bucket's link text** sent - "B45 test: eDrugstore: Here is your link ...". Jeel's "2" afterwards kept for a person, not answered (rule 2d) - right. **Antibiotics**: the test bucket's conversation expired (above); the phone added to `weightloss` - antibiotics started, its question at 00:39:27, its time moved back 61 minutes; Seri's call placed 00:40:00, a machine, the beep, `voicemail` - **antibiotics' voicemail**, heard by Jeel: "Hi, this is Seri calling from eDrugstore ... Please call us back at 480-530-8582" - the dev number. Each call Seri's; each bucket's own words | - |
| Care | 2026-12-06 | For line 13 (Jeel): antibiotics' conversation, its call made, set to expire now on the local database - its `expires_at` was 2026-12-13 00:39:27.654864+00 UTC - for the worker's sweep to expire it. Local only | - |
| 13 | 2026-12-06 | The phone added to `weightloss` (Jeel): antibiotics started, its question at 00:46:44 UTC, its time moved back 61 minutes. The api alone restarted with a refused OpenAI key - the worker keeping the real one, the two told apart by a fingerprint of each, never printed - as A34's call 138. Seri's call placed, a person; her introduction by code after "Yes."; "How much is it?" - `ai_relay.model_failed`, "OpenAI 401 invalid_api_key", no part of the key - `fallback`, `model_failed`. **The goodbye line**, said after her session (`NO_SCRIPT_GOODBYE`), heard by Jeel: "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!" **A call back due now** (`auto_call.callback_booked`, `because: 'seri_failed'`); the lead the newest of the promised calls in the queue, ahead of every Hot, Warm and Low lead - 34th of 59, the 33 before it older promised calls of earlier local tests (promised calls go longest waiting first), so first on a queue without them. The api restarted with the real key, the two fingerprints the same again | - |
| Care | 2026-12-06 | For lines 14, 15 and 17 (Jeel): the lead picked up and Closed as Sold - line 13's call back taken, then done by the outcome - and antibiotics' conversation, its call made, set to expire now on the local database - its `expires_at` was 2026-12-13 00:46:44 UTC. Local only | - |
| 14 | 2026-12-06 | The phone added to `weightloss` (Jeel) - antibiotics started, its question at 00:56:34 UTC (first switching antibiotics' **Texts** off by mistake, 00:55:40, which left the group unread, and on again, 00:56:28 - each recorded). Seri switched off for both buckets on Admin > Configuration (Jeel; `ai_agent.switched`, `via: 'website'`). The question's time moved back 61 minutes: due, and **nobody called** - `auto_call.no_caller` logged once, no call in more than two looks | - |
| 15, 17 | 2026-12-06 | From Admin > Configuration (Jeel): antibiotics' Seri on (01:00:39), its **Calls off** (01:00:41) - **no call**; the look under way as they landed read the switches before the second and its due leads after it, so logged "dialling again", then "no caller" the next look - its log only. Antibiotics' **Calls on** - **Seri's call** at the next look, 01:02:15, antibiotics' pack, a person; "No thanks", `end_call`. Seri on for antibiotics only, the test bucket's off throughout - with one phone the test bucket had no lead due meanwhile, so a bucket with her off not called is line 14's. Every switch in the activity log, by Jeel, `via: 'website'`, and each followed by the next look | - |
| Care | 2026-12-06 | For line 16's second half (Jeel): antibiotics' conversation, its call made, set to expire now on the local database - its `expires_at` was 2026-12-13 00:56:34.218412+00 UTC. Local only | - |
| 16 | 2026-12-06 | "Taking calls" off, so nobody free; the phone rang the dev number (Jeel). **Antibiotics** - its conversation the newest: missed at once, ringing nobody (`agent_id` empty), **its line** heard - "Thank you for calling eDrugstore. Our team member is not available right now, and will call you back shortly. Goodbye." - **its text**, "eDrugstore: Sorry we missed your call. A team member will call you back shortly.", the lead "Missed call" in the queue. **Test bucket** - antibiotics' conversation expired (above), the phone added to "b45 renamed": its conversation started, and its in-app group, deleted in line 11, made again as "b45 renamed - In app" (`bucket.in_app_group_created`, with the one it replaces); the phone rang the dev number: **its line** heard, "B45 test: Thank you for calling eDrugstore...", **its text**, "B45 test: eDrugstore: Sorry we missed your call...". Each bucket's own words, by the newest conversation's bucket | - |
| 18 | 2026-12-06 | STOP replied to the test bucket's question (Jeel, 01:12:47 UTC): the number blocked (`dnc.blocked`, `sms_stop`, the block of a November test, released since, kept in the record), the test bucket's conversation suppressed, nothing sent by the app. **Both buckets blocked**: EZ Texting locked the contact - no group could be added to it in the dashboard - so the arrival rule was asked instead, read-only, on the real query: antibiotics and the test bucket each `blocked`, no conversation, nothing sent. START (01:14:51): the block released (`dnc.released`, `sms_start`), the row kept; the START flagged for a person (`has_unread_inbound`). **On production**: released, on its Admin > DNC list (Jeel). After START the arrival rule still answers `blocked` - the newest conversation suppressed: "a person whose newest conversation is suppressed gets nothing, ever" (`STATE-MACHINE.md`, "A number that comes back"); START lifts the block for agents, and reopens no conversation, as designed | - |
| End | 2026-12-06 | After the last line: the worker stopped; this session's subscription deleted - the account back to its two permanent ones, the client's Zapier one and production's - and the tunnel stopped; "b45 renamed" and "b45 renamed - In app" deleted on the account, each checked by id and name against the test bucket, `weightloss` and "weightloss - In app" kept ("b45 test - In app" went in line 11). Locally: the test bucket's texts and calls off, its Seri off already - its groups gone, health's groups check names them while the bucket stays; the calling hours put back, the same as the copy; `EZT_SOURCE=WebInterface` again. `PUBLIC_URL` and the dev number still name this session's tunnel - set again by the next test that needs calls (`TWILIO-SETUP.md`) | - |

### The local database

The repair, in one transaction: each lead with a robot call older than all its
conversations given an expired conversation in antibiotics' flow, a second before
its first such call. Nothing deleted or changed; 42 rows added.

```sql
INSERT INTO conversations (lead_id, status, flow_id, created_at)
SELECT k.lead_id, 'expired',
       (SELECT f.id FROM flows f JOIN buckets b ON b.id = f.bucket_id WHERE b.key = 'antibiotics' AND f.is_active),
       min(COALESCE(k.started_at, k.created_at)) - interval '1 second'
FROM calls k
WHERE k.direction = 'automated' AND NOT EXISTS (
  SELECT 1 FROM conversations c WHERE c.lead_id = k.lead_id AND c.created_at <= COALESCE(k.started_at, k.created_at))
GROUP BY k.lead_id;
```

Run after 029, before 030 - local only, never on production.

## Done when

- [x] Every line ticked with its date; anything wrong becomes its own fix on its own
      branch, linked here - one found: [B56](B56-list-lags-behind-a-move.md), lines 1
      and 2 walked again with it.

## Tests

The checklist.

## Docs to update in the same commit

This ticket; `docs/BUCKETS.md` (what was heard).

## Not in this ticket

Production (B46).

## As built

All eighteen lines walked, 2026-12-04 to 2026-12-06, with Jeel's phone on the test
account and the dev number. What the stubbed e2e could not show, and these did:

- **EZ Texting's contacts list lags behind a move** by a minute or more - fixed by
  B56 before B46; with it, every read after a move left the person alone, over
  ten times in the walk, once at the very case that texted the phone before.
- **EZ Texting is slow to show an add** too - a read or two late - which only delays
  a person, never loses them.
- **An opted-out contact is locked on EZ Texting**: no group can be added to it.
- **The robot calls only while someone takes calls** - "Taking calls" on, a
  browser open - and **after a person has spoken to Seri, their texts go to a
  person** (rule 2d): both by design, both noted in `RUNNING.md` or here.
- **After STOP and START the person gets nothing from any bucket again** - their
  newest conversation is suppressed - while agents may call and text them: by
  design (`STATE-MACHINE.md`), seen for real.

Built differently from the checklist: one phone plays every part, so between calls
its conversation was ended by an outcome or set to expire on the local database, and
a question's time moved back an hour rather than waited for - each recorded above,
local only. The calls lines ran on a Saturday evening with the local calling hours
widened, then put back. Line 18's "both buckets blocked" was read from the arrival
rule, as EZ Texting would not take the opted-out contact into a group. The test
bucket used antibiotics' Seri pack (Jeel, 2026-12-04).

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
