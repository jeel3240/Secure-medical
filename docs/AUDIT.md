# Nothing is lost: the activity log and the raw archive

The company keeps data as proof, so every action a person or the system takes is
one row in `activity_log`, and every request EZ Texting and Twilio send is kept as
it arrived in `webhook_events`. Two rules hold for both: **a record is written with
its action** - in the same statement or transaction, so neither exists without the
other - and **a record cannot be altered**: the database refuses every change and
delete, whoever asks. The list of actions is `ACTIVITY_ACTIONS` in
`backend/src/core/activity.ts`, the writer `backend/src/db/activity.ts`; the
tables' columns are in `SCHEMA.md`.

## The actions

Each row names who did it (`actor_id`, none when the system did - a webhook,
Twilio, the worker), what (`action`, `area.verb`), the lead or the list customer
and the user it was done to, and in `detail` what would otherwise be lost. A statement records **only
what changed**: moving a callback to the time it already has, marking a done
callback done again, or releasing a lead nobody holds writes nothing.

| Action | When | Actor | `detail` keeps |
|---|---|---|---|
| `lead.picked_up` | An agent picks a lead up. Resuming a lead already held records nothing. Taking an automated call's transfer picks the lead up too, from whoever held it, and so does taking a call back that rang everyone free | The agent | `tookOverFrom` when taken from a deactivated agent - or, with `via: 'transfer'` or `via: 'call_back'` and the `callId`, from any agent |
| `lead.released` | The Release button, a superadmin's force-release, or an outcome letting go of the lead | Who released it; subject, the holder | `heldSince`, `forced`, `because: 'outcome'` |
| `reply.read` | An unread reply is opened - once, by whoever cleared it - or cleared by an outcome saved on the lead | The agent | `because: 'outcome'` when an outcome cleared it |
| `note.added` | A note is saved | The agent | `noteId` - the text stays in `notes`, not copied |
| `lead.details_saved` | The agent holding a lead saves its name or email, and something changed (`PAY-PER-CALL.md`, "Name and email"); or Seri, on a call to us, fills an empty one from what she heard (F15, `AI-AGENT.md`, "A detail she keeps") - in the transaction that keeps the detail | The agent; none for Seri's | `changed` - each field changed, `firstName`, `lastName` or `email`, with `from` and `to`: the value replaced is kept here, where the lead's row no longer has it; Seri's: `by: 'seri'` and the `callId` |
| `outcome.set` | Closed or DNC is saved | The agent | `value`, `reason` - why it was closed, null on DNC or a Closed with none (B04) - `dispositionId` |
| `callback.booked` | A callback is booked, in the statement that books it. Seri's is for the lead's holder when an active agent holds the lead, otherwise open to everyone, with no subject | Who booked it; none for one the system booked for a missed call, or Seri's. Subject, whom it is for | `callbackId`, `scheduledAt`; a missed call's `because: 'missed_call'`; Seri's `via: 'seri'`, `callId`, `timeZone` - the lead's zone she agreed it in. A list customer's names them (`list_customer_id`), no lead (F08). Her one-line reason is on the callback (`note`), not here |
| `callback.taken` | A call back nobody had became an agent's - one Seri booked, or one whose agent was deactivated: the first to pick the lead up takes it (`CALLBACKS.md`, "A call back nobody has"), in the same statement as the pick-up. On the lead's timeline | Actor and subject, that agent | `callbackId`, `scheduledAt`; `from`, the deactivated agent |
| `callback.rescheduled` | Its time changes | Who moved it | `callbackId`, `from`, `to` |
| `callback.done` | Marked done, finished by an outcome, or - a missed call's callback - by the lead being got back to | Who did that | `callbackId`, `scheduledAt`, `because`: `outcome`, `called_back`, `texted_back`, `answered`, or `seri_booked` - a missed call's replaced by Seri's, by nobody, with `bookedCallbackId` (F15) - none when marked done by hand on My Callbacks; a list customer's (F08, naming them): `rebooked`, `called_back`, `answered`, `transfer_taken`, `status_set` or `form_filled` |
| `callback.reopened` | A done callback is un-done | Who reopened it | `callbackId`, `wasDoneAt` |
| `sms.sent` | An agent's own text went out | The agent | `messageId`, `tookOver` |
| `sms.failed` | EZ Texting refused an agent's text - in the statement that writes the failed message | The agent | - |
| `sms.blocked` | A text refused for a blocked number, or for a number with no permission to be texted (`PERMISSIONS.md`). It leaves no message row, so this is its only record. An automated text refused so is recorded the same way, in the statement that drops its row (`db/outbound.ts`) | The agent; none for an automated text | `because: 'no_text_permission'` when that was why; nothing for a blocked number |
| `call.started`, `call.ended`, `call.refused` | A call. A refused call leaves no `calls` row, so the log is its only record. An automated call's say `direction: automated`: refused as `not_found`, `blocked`, `no_permission` (no permission to be called, `PERMISSIONS.md`), `already_called`, `bucket_off` (B34), `no_caller` (Seri not taking it, and every call is hers since B54 - `no_script` before B53) or `not_test_number`; ended as `failed` with `reason: twilio_refused`, `twilioStatus` and `twilioCode` when Twilio would not place it for the lead's number (`AUTO-CALLS.md`, "How a call is placed"), `reason: not_placed` with the same when it refused for our account's reasons and the lead's call was not used ("When Twilio refuses"), or `reason: no_webhook` when its placing was never confirmed and no webhook named it within 10 minutes ("Traffic"). A list customer's call names the list customer, no lead, and is refused as `not_found` (the id in `listCustomerId`), `list_not_calling`, `blocked`, `no_permission`, `lead`, `not_due`, `under_way` or `not_test_number` (C12). A rep's call to one from their page says `direction: outbound`, the rep as actor, and is refused as `not_found`, `not_active`, `no_phone`, `blocked`, `lead` or `under_way` (E11) | The agent; none for an automated call | `callSid`, `callId`, `outcome`, `durationSec`, `reason` |
| `call.incoming` | A lead rings our number and an agent is rung; or, for a lead nobody owns, everyone free; or nobody to ring, and Seri takes it (F19) - a hidden number's too, naming nobody (F24). From a number we hold no lead for, one is made first (`PAY-PER-CALL.md`); only a hidden number, or a call-list customer whose list call is under way, leaves no `calls` row, so the log is its only record | None; subject, the agent rung - none when everyone free rang | `callId`, `callSid`; `ring: 'group'` and `rung`, how many; for an unknown number - a hidden number - `phone` and `known: false`; a call-list customer calling back names them (`list_customer_id`), with `ring` and `rung`, or `known: false` and `because: 'list_call_under_way'`; `newLead: true` when the call made the lead - its arrival and conversation written in the same transaction (`PAY-PER-CALL.md`); `ownerOff`, the lead's own agent not rung alone because their switch was off (F06); `to: 'seri'`, handed to Seri (F19) |
| `call.caller_named` | A call to us that named nobody - a hidden number - names its caller from the number Seri read back and they confirmed (F24, `PAY-PER-CALL.md`), in the transaction that keeps the detail (`saveHeard`): a lead with it, a list customer's, or a lead made with it - its arrival and conversation in the same transaction | None | `callId`, `phone`, `newLead: true` when it made the lead. Names the lead or the list customer |
| `permission.caught_up` | The worker wrote the grants an event should have written and did not - an arrival, an upload or a 2 that the code from before F01 took in during a deploy (F30, `PERMISSIONS.md`, "Caught up"), in the statement that writes them. Once per event | None | `arrivalId` or `callId`, `phone`, `source`, `kinds`. Names the lead or the list customer |
| `call.to_seri` | A call to us rung with nobody picking up handed to Seri (F20, `INCOMING-CALLS.md`, "Who rings"), in the transaction that lets the rung agent go of it (`calls.agent_id` cleared - kept here); or a list customer's 1 nobody took, handed to her on the robot's call (F22), in the transaction that marks it hers. Once per call | None; subject, the agent it rang alone | `callId`, `callSid`, `rang` - that agent, null for a ring to everyone free or a list call; a list call's `via` - `press_1`, `ring`, `hold` - and `via: 'transfer'` for her own call's yes nobody took, she back on the line (F23). Names the lead or the list customer |
| `call.taken` | A person accepted a lead's call that rang everyone free - once per call, the first to accept - or a call-list customer's call back, naming the customer, with no lead to take (E09). The call and the lead are theirs from then (`lead.picked_up`, `via: 'call_back'`; `INCOMING-CALLS.md`, "Who rings"). Without it, nothing would say who took a call no one was rung for by name | The person | `callId`, `callSid`; `tookOverFrom` when the lead was someone else's |
| `call.missed` | An incoming call nobody answered | None; subject, the agent it rang - none when it rang everyone free | `callId`, `callSid`; `direction`, `outcome`, `durationSec` when a ring went unanswered; `because: 'no_agent'` when there was nobody to ring, with `newLead: true` when the call made the lead - a ring nobody answered is recorded when the call ends, without it |
| `call.outcome_corrected` | A call's outcome put right by a migration: 056 turned every call to us saved `answered` with nobody on it - a caller who hung up during the recording notice, closed from Twilio's record of their side - into `missed` (E12, `TWILIO.md`, "Calls whose end never came") | None | `callId`, `from`, `to`, `durationSecWas`, `because: 'nobody_took_it'`, `migration`; names the lead or the list customer |
| `call.held` | A "yes" nobody could take went on hold, waiting for someone on a call or just off one (`AUTO-CALL-TRANSFER.md`, "The hold line") - once per call | None | `callId` |
| `call.transferred` | A person took an automated call's transfer (`AUTO-CALL-TRANSFER.md`, "The transfer") - once per call, whoever held the lead. Without it, a transfer taken by the lead's own holder, or after the browser's pick-up reached the server first, would leave no record. A list customer's transfer names the list customer, no lead, and picks nobody up (C13) | The person | `callId`; `tookOverFrom` when the lead was someone else's |
| `call.answered_by` | Twilio's verdict on who picked up a call we placed - an agent's or an automated one. On an automated call it is also what the voicemail message acted on (`AUTO-CALLS.md`, "Voicemail"); the takeover itself is the call's `script_result`, `voicemail_left`, or `unanswered` for a fax hung up on, written once | None | `callId`, `callSid`, `answeredBy`; `outcome` once the call has ended; `outcomeWas` when the verdict changed an agent's `answered` call to `voicemail` - the row is overwritten, so this is what it said |
| `call.recorded` | A call's recording is ready, and its transcript is put in line | None | `callId`, `callSid`, `recordingSid`, `durationSec` |
| `call.transcribed`, `call.transcript_failed` | The transcript is in, or given up | None | `callId`, `transcriptSid` and the number of `lines`; or the `reason` |
| `dnc.blocked` | A number is blocked: a STOP reply, an agent's DNC outcome, a contact arriving from EZ Texting already opted out, a lead saying stop on the automated call (reason `call_opt_out`) - or a caller saying it to Seri on a call to us, a lead or a list customer, whose list's calls stop with it (`list_customer.stopped`, F18) - or a rep's Remove from list on a list customer (reason `list_removed`, the record naming the customer, C24) - once, however often Twilio repeats the request (`AGENT-WORKSPACE.md`, "Blocking a number") | The agent for an outcome, the rep for a Remove; none otherwise | `phone`, `reason`, and `previous` - what the row said before a re-block overwrote it |
| `dnc.released` | A block is lifted: a START reply, the only thing that releases one on a server; on a laptop also `dev:auto-call -- --unblock`, released as `dev_test` | None | `phone`, `releaseReason`, `blockReason`, `blockedAt` |
| `calls.availability_changed` | The "Taking calls" switch went on or off - by the person, or because they signed in or out; or off by the server because they let a transfer, or a call to us, ring out (`AUTO-CALL-TRANSFER.md`, "Letting a transfer ring out turns it off"). Only when it really changed | The person; none for `missed_transfer` or `missed_ring`, the person its subject | `on`, and `why`: `by_hand`, `sign_in`, `missed_transfer` or `missed_ring` (each with the `callId`) or `sign_out` |
| `auto_calls.switched_on` | The worker started placing automated calls after they were off, or for the first time - leads that arrive after it are called before those already waiting (`AUTO-CALLS.md`, "When a lead is called"). It overwrites `settings.auto_calls_since`, so the time it replaced is kept here | None - someone set `AUTO_CALLS=on` | `since`, `previousSince` |
| `ai_agent.switched` | **No longer written since B58** - kept for the rows that carry it. Seri switched on or off for a bucket - `npm run ai-agent -- <bucket key> on\|off` on the server, or the Seri card on Admin > Configuration (`AI-AGENT.md`). Only when it really changed. It overwrote `buckets.ai_agent_on` (B35; `settings.ai_agent` before), so what it said before is kept here. Since B58 her calls are the bucket's calls switch: `bucket.switched`, `which: 'calls'` | The superadmin who clicked; none from the command | `bucketId` (since B35 - none before, when there was one switch), `from` (null when never set, before B35), `to`, `via: 'command'` or `'website'` |
| `bucket.switched` | A bucket's switch changed - its texts, `npm run bucket -- texts <key> on\|off` (`BUCKETS.md`, "Switching a bucket on", B26), or its calls, `npm run bucket -- calls <key> on\|off` (`AUTO-CALLS.md`, "A bucket's switch", B34) - Seri's calls to its leads, the one switch for them since B58, never calls to us or her next-day calls (F47, F48) - on the server, or its Texts or Calls card on Admin > Configuration (`ADMIN.md`, B32). Only when it really changed. Switching calls on overwrites `buckets.calls_since`, so the time it replaced is kept here | The superadmin who clicked, from Admin (B32); none from the command | `bucketId`, `which` (`texts` or `calls`), `from`, `to`, `via: 'command'` or `'website'`; calls switched on, `since` and `previousSince` (null when never) |
| `bucket.switches_joined` | A bucket's calls switch and Seri's own for it joined into one, by migration 044 (B58; `AI-AGENT.md` section 7) - once per bucket, before her column, `buckets.ai_agent_on`, was dropped: its last record. Its calls stay on only where both were on | None - the system's | `bucketId`, `callsOn` and `seriOn` as they were, `callsOnNow` |
| `bucket.voice_changed` | A bucket's voice - the one its calls' own lines are said in, not Seri's - changed, by migration 050: Google's "Kore" to "Leda", chosen by ear (Jeel, 2026-12-16). Once per bucket moved; the only record of the voice it replaced | None - the system's | `bucketId`, `from`, `to`, `via`: `migration` |
| `list_calls.switched` | The server's switch for list calls, `settings.call_lists_on`, changed - by migration 051, Phase 9's deploy (C29), off to on; a later migration switching it off records the same. Only when it really changed: a server already on records nothing. The only record of the value it replaced | None - the system's | `from` and `to`, the setting's words as written (`'false'`, `'true'`), `via`: `migration` |
| `bucket.group_set` | One of a bucket's EZ Texting groups set (`BUCKETS.md`, "Finding people", B21): any bucket's by `npm run bucket -- group <key> "<name>"`; the in-app group found on the account under its name - and, once, at production's first cycle after Phase 8's deploy, antibiotics' main group filled from `EZT_GROUP` by the worker (`via: environment`, until B55). It overwrites the group the bucket held, so that is kept here. Only when it really changed | None: the worker, or the command on the server | `bucketId`, `which` (`main` or `in_app`), `groupId`, `groupName`, `from` (`{ id, name }`, null when none), `via`: `environment`, `command` or `found` |
| `bucket.in_app_group_created` | The app created a bucket's in-app group, "<main group> - In app", on the client's EZ Texting account, with a note - once per bucket, first by the switch-over (B25) | None | `bucketId`, `groupId`, `groupName`, `from` (a gone in-app group it replaced, else null) |
| `bucket.group_renamed` | The worker's look found one of a bucket's groups under a new name on the account, matched by id, and the bucket follows it - the old name overwritten, so kept here | None | `bucketId`, `which`, `groupId`, `from`, `to` |
| `bucket.group_missing` | The look found one of a bucket's groups gone from the account - its id no longer listed; `*_missing_since` set, health degraded | None | `bucketId`, `which`, `groupId`, `groupName` |
| `bucket.group_found` | A group recorded gone listed again; `*_missing_since` cleared | None | `bucketId`, `which`, `groupId`, `groupName`, `missingSince` |
| `bucket.switch_over_moved` | Written by nothing since B55, past rows kept. A cycle of a bucket's switch-over (B25, `POLLER.md`, "The switch-over - a record") moved people in its main group from before the two-group read to its in-app group, on the client's EZ Texting account, without a text - or took in a contact newer than the old checkpoint. Who they were is not kept: most the app never took in; those it did have their arrival marked moved. Only for a cycle that moved or took in someone | None | `bucketId`, `moved`, `takenIn`, `fromGroupId`, `toGroupId` |
| `bucket.switched_over` | A bucket's switch-over finished - once, in the transaction that fills `buckets.switched_over_at` and settles the bucket's other old arrivals. It keeps the old poller's last checkpoint - its only record since 046 deleted the row (B55). Written by nothing since the switch-over's code went; past rows stay | None | `bucketId`, `checkpoint` (null when there was none), `moved` and `takenIn` (the cycles' totals), `settled` |
| `ai_agent.started` | Seri took a call: Twilio's relay connected and named it - her own automated call, or a call to us handed to her (F09). In the transaction that writes `calls.ai_started_at`, once per call; again, with `back`, for her comeback after a transfer nobody took, with `calls.ai_back_at` (F10). What was said is in `call_ai_turns`, never here | None | `callId`, `knowledgeKey` (the pack, B36), `knowledgeVersion`; a comeback's `back: true` and `knowledgeKey`. A list customer's call names them |
| `ai_agent.reconnected` | The line to our server dropped on a call of Seri's - the api restarting, or the network - and Twilio opened the relay again: the call was picked back up where it was (`AI-AGENT.md`, "When the line drops"). In the transaction that reads the call's turns. Up to five per call | None | `callId`, `attempt` (Twilio's count, or null), `ended` - she had already chosen her action, which was carried out; `back` in a comeback |
| `ai_agent.ended` | How Seri's part ended - one of her five actions, or `fallback` - in the transaction that writes `calls.ai_ended_with`, once per call; her comeback's in `calls.ai_back_ended_with`, with `back` (F10). Also when the relay ends her part itself: `end_call` for silence or the time limit, `fallback` when she failed - what the robot counts before pausing. A call back's time and reason are in the `action` turn of `call_ai_turns` | None | `callId`, `action`; `reason` for `end_call` (`no_response`, `time_limit`, or hers); `why` for `fallback` - `model_failed`, `model_slow`, `socket_error`, `relay_failed`, `twilio_failed` (Twilio's side failed before the relay recorded anything, written by `/auto/ai-after`), or, for an end Twilio hands back that cannot be read, `no_handoff`, `unreadable_handoff`, `unknown_action` (`fromHandoff`, `ai/actions.ts`) |
| `list.uploaded` | A file stored as a list, a draft - every row kept, each set aside or to call - in the same transaction as the rows | The person | `listId`, `fileName`, `rows`, `toCall`, and `setAside`: each reason's count |
| `list.started`, `list.paused`, `list.resumed`, `list.cancelled` | A person moved a list: start and cancel a draft, pause a list calling, resume one paused. A refused move records nothing | The person | `listId`, `from`, `to`; a start also `setAside`, the rows set aside as waiting in another list |
| `list.done` | A list calling or paused with nobody left to call - every customer set aside or with a result - finished by itself, in the look's tidying | None: the system | `listId`, `from`, `to` |
| `list_customer.settled` | A list call's end turned into its customer's try - once a call, whichever path ends it | None: the system | `listId`, `callId`, and after it `tries`, `notPlaced`, `result`, `nextTryAt`; names the list customer |
| `list_customer.stopped` | A waiting list customer no longer called: the number now on the DNC list, now a lead's, or the tries setting used up | None: the system | `listId`, `why` - `dnc`, `lead`, `tries`; names the list customer |
| `list_customer.form_sent` | A list customer's form text sent - or asked for with no answer in time, which may have gone: `confirmed` false - in the transaction that keeps EZ Texting's answer (`sendFormText`) | None: the system | `callId`, `textId`, `eztMessageId` when sent, `confirmed`; names the list customer |
| `list_customer.form_failed` | A list customer's form text refused by EZ Texting: the text failed, and the customer due again - the try redone when the call had settled | None: the system | `listId`, `callId`, `textId`, `settled`, and after it `result`, `nextTryAt`; names the list customer |
| `list_customer.form_filled` | A list customer's form submitted through their link: the version of their details, the status set by the form - a rep's Remove kept - and Form sent become Form filled, in the same transaction (`saveFormAnswers`) | None: the customer's doing | `listId`, `detailsId`, `contactBy`, and `status` and `result`, each `from` and `to`; names the list customer |
| `list_customer.form_refused` | A submission through a list customer's link refused: past its month, or its 20 taken. Nothing saved, so a late answer leaves its trace; a code no one holds names no one, and is only logged | None: the system | `listId`, `why` - `expired`, `too_many`; names the list customer |
| `list_call.pressed` | A list customer pressed a key on their call, kept once a call, in the same transaction as the key (`listCallResult`) | None: the customer's doing | `callId`, `key`; names the list customer |
| `list_customer.note_added` | A note on a list customer's page, by anyone signed in - in the same statement as the note, so neither is kept without the other | The person | `noteId`, `listId`; names the list customer. The note is its own add-only row |
| `list_customer.status_set` | A rep set a list customer's status - SMS, Email or Remove from list - in the transaction that writes it, the row locked; only when it changes. Remove's block is the same transaction's `dnc.blocked`, naming the customer | The rep | `listId`, `from`, `to`, and who set the one replaced, `fromWho` (`rep` or `form`) and `fromBy`; for Remove, `blocked` - false when the number was on the list already or there is none |
| `list_customer.email_checked` | A rep confirmed a list customer's newest email - in its write's transaction; not when it was confirmed already | The rep | `listId`, `email`, and the confirmation it replaced under `previous` (`email`, `by`, `at`) |
| `list_customer.details_saved` | A rep saved a version of a list customer's details, or Seri took down a new email on a call to us (F15) - in the transaction that adds the version; none when nothing differs | The rep; none for Seri's | `listId`, `detailsId`, and each field `changed`, `from` and `to` - from the newest version before; Seri's: `by: 'seri'`, the `callId`, and `email` from the newest given, else the file's |
| `list.lines_changed` | A list's lines changed (`CALL-LISTS.md`, "The lines"), in any state; only when something differs | The person | `listId`; each line that changed under `lines`, each `from` and `to` - the words overwritten on the list; rows before 2026-12-16 may hold `callerName` too - the name was typed then, Seri's on every list since |
| `list.downloaded` | A list's results file downloaded - every row, phone numbers included - in the transaction that reads it, so no download goes unrecorded | The person | `listId`, `rows` - how many; `columns` - the keys of the columns it held, in the file's order, only when some were left out (C30): a record without it held every column |
| `dev.test_reset` | A local test script changed a test lead's rows: `ask_again` (`dev-ask-again`: the open conversation expired, a new one started), `number_moved` (`dev-auto-call --again`: this lead's number given to a fresh test lead), `conversation_given` (`dev-auto-call`: a lead with none given one, nothing texted). The scripts refuse production, so this is only ever on a laptop | None | `what`; for `ask_again` the `expired` ids; for `number_moved` `phone` (the number it had), `now` (the one it has) and `freshLeadId` |
| `auth.signed_in`, `auth.signed_out`, `auth.password_changed` | Sign-in, sign-out, a password changed | The person | - |
| `auth.sign_in_failed` | A refused sign-in | None | The `email` tried and `why`. Never the password |
| `user.created`, `user.updated`, `user.password_reset` | A superadmin changes an agent's account | The superadmin; subject, the account | `created`: `email`, `name`, `role`. `updated`: `changes`, each field as `{ from, to }`. `password_reset`: nothing more. Never a password |

## Not recorded here

| What | Its record |
|---|---|
| The automated SMS flow - every question, reply and thanks; the first questions the resend after an outage sends (`OPENERS.md`); the text after a missed call; the link a lead asked for on the automated call | Its row in `messages` |
| A lead arriving | `leads`, and each time it is taken into a bucket its row in `bucket_arrivals` - add-only (below) |
| A conversation completing or expiring | `conversations` |
| Each answer a lead gives by text | `conversation_answers` - add-only, tied to the text it was read from |
| Each answer on a robot call of the script's, until B54 removed it | `call_answers` - add-only, with what Twilio heard |
| Each turn of Seri's conversation | `call_ai_turns` - add-only |
| Each ring of a lead on hold to someone who came free | `call_offers` - who, when, how it ended |
| Each robot call the worker places | Its `call.started`, as for one placed by hand |
| A reply not counted because it arrived before our text had gone out | Its row in `messages`, and the log line `reply.before_our_text` (`LOGGING.md`) |
| Whether a browser can take a call right now (`users.ringable_until`) | Nothing: it is the present moment, said by each open browser every half minute and overwritten each time - nobody did anything. The "Taking calls" switch, which a person does turn on and off, is recorded (`calls.availability_changed`) |

## How a record is written

A record written separately could say something happened that was rolled back, or
miss something that was not.

| Where the action is | How its record is written | Example |
|---|---|---|
| One statement | A CTE in that same statement | Picking up a lead is one `UPDATE`, so two agents cannot both win; its record is in the statement (`db/claims.ts`) and the race rule holds |
| Several statements | The same transaction | An outcome (`db/dispositions.ts`), an agent's text, starting a call, a lead calling in. The end of a call is one statement writing the call's end, the callback a missed call books and all three records (`finishCall`, `db/calls.ts`) |
| Sign-ins and account changes | `deps.activity` in the routes, just after the change rather than atomically with it - the user store is an interface the tests replace | `api/auth/` |

**A list customer is named in `list_customer_id`** (`CALL-LISTS.md`), as a lead in
`lead_id` - a list customer is never a lead. `recordActivity` writes it from
`listCustomerId`. In a statement, `activityInsertSql` keeps its five columns, written
by position across the code, for a record about a lead alone; a record copied from a
`calls` row - whose party is a lead or a list customer - uses
`activityInsertWithCustomerSql`, `list_customer_id` last, so a list call's record
names its customer and a lead's its lead (C04). Those are the call's records: its
end and a missed call (`finishCall`), Twilio's verdict (`recordAnsweredBy`), a call
Twilio refused (`failAutomatedCall`) or never confirmed (`closeUnplacedCalls`), a
call put on hold (`holdCall`), and its recording and transcripts
(`db/transcripts.ts`). `dnc.blocked` (`blockNumber`) names the lead holding the
number, and the list customer its caller passes - a rep's Remove (C24).

## Add-only tables

A record that can be edited is not proof. A trigger refuses every `UPDATE` and
`DELETE` on these, from the app, a script or someone in `psql`:

```
activity_log is add-only: rows cannot be changed or deleted
```

| Table | Trigger | Refuses |
|---|---|---|
| `activity_log` | `activity_log_add_only` | Every change and delete |
| `webhook_events` | `webhook_events_add_only` | Every change and delete |
| `conversation_answers` | `conversation_answers_add_only` | Every change and delete |
| `call_answers` | `call_answers_add_only` | Every change and delete |
| `call_ai_turns` | `call_ai_turns_add_only` | Every change and delete |
| `call_details_heard` | `call_details_heard_add_only` | Every change and delete: a read-back confirmed is a new row. Like her turns, it is its own record - no activity row per detail (F13) |
| `call_offers` | `call_offers_end_once`, `call_offers_never_deleted` | Anything but writing an open offer's end once (`call_offers: only an offer's end can be written`, `call_offers: an ended offer cannot be changed`), and every delete (`call_offers: rows cannot be deleted`) |
| `bucket_arrivals` | `bucket_arrivals_moved_once`, `bucket_arrivals_never_deleted` | Anything but filling an empty `moved_at` once (`bucket_arrivals: only an arrival's moved_at can be written`, `bucket_arrivals: a moved arrival cannot be changed`), and every delete (`refuse_change()`) |
| `list_customer_notes` | `list_customer_notes_add_only` | Every change and delete |
| `list_customer_details` | `list_customer_details_add_only` | Every change and delete: a new version is a new row |
| `list_texts` | `list_texts_state_only`, `list_texts_never_deleted` | Anything but the state - once, away from `sending` (`list_texts: a text's state changes once, from sending`) - and EZ Texting's id once (`list_texts: EZ Texting's id cannot be changed`; else `list_texts: only a text's state and EZ Texting's id can be written`), and every delete (`refuse_change()`) |
| `list_customers` | `list_customers_file_kept`, `list_customers_never_deleted` | A change to the file's values or the row's place in it (`list_customers: the file's values cannot be changed`), to a form's code once given (`list_customers: a form's code cannot be changed`), and every delete (`refuse_change()`). Tries, result and status change as the list runs, each change recorded by the code that makes it (`CALL-LISTS.md`, rule 7) |
| `call_lists` | `call_lists_never_deleted` | Every delete (`refuse_change()`); a list's state and lines change, each change recorded |
| `contact_permissions` | `contact_permissions_add_only` | Every change and delete. A grant has no activity row of its own: it is written in the transaction of the action that gives it, which is recorded - the arrival, `list.uploaded`, `list_call.pressed` (`PERMISSIONS.md`) |

## The raw webhook archive

`webhook_events`: every request EZ Texting and Twilio send, stored before anything
is decided about it - including the ones we go on to ignore, and the replies to
the client's own campaigns that EZ Texting delivers to us (`EZTEXTING-API.md`):
they are what was sent to us.

| Source | Archived | Not archived |
|---|---|---|
| EZ Texting | After the path token is checked, and outside the handler's transaction, so a request that is ignored or fails is still on record | A wrong-token request - it is not EZ Texting's |
| Twilio | Once the signature is verified. A failure to archive is logged, `twilio.archive_failed`, and does not stop the call | A request whose signature fails |

**What is kept is the body as our server read it, not the request's bytes.** EZ
Texting's JSON is parsed by `express.json` and Twilio's form by
`express.urlencoded` before the route sees it, and the archive writes that back
out as JSON (`archiveWebhook`, `db/activity.ts`). Every field and value is there;
the whitespace, how a number was written, and a key EZ Texting sent twice - JSON
parsing keeps the last - are not. A field Twilio sends twice comes back as a list
of both. Keeping the raw bytes would mean reading the body before the parser does;
nothing has needed more than the fields.

**`JSON`, not `JSONB`.** JSONB reorders keys and drops duplicates; this is kept as
proof of what was sent, so it keeps the keys in the order they came. The live
check caught the difference.

## A lead with history cannot be deleted

No foreign key to `leads` cascades, so a delete is refused while any row still
points at the lead. Nothing in the app deletes a lead; the database refuses rather
than relying on that.

**Locally, to start over,** delete nothing - empty the tables:

```sql
TRUNCATE leads, dnc_list, webhook_events RESTART IDENTITY CASCADE;
```

`TRUNCATE` is not stopped by the add-only triggers, which is what makes a local
reset possible. It needs the table owner's rights. Never run it on production.

## What the log does not cover

| Not covered | Where instead |
|---|---|
| Call audio | Recorded when the transcription service is set; the audio stays at Twilio, and we keep its id and the transcript (`call_recordings`, `call_transcripts`). The lead hears a recording notice first - `TWILIO.md` |
| Losing the database | RDS: automatic backups with enough retention, deletion protection on the instance, and optionally a daily dump to S3 - AWS settings, checked by Jeel (`ARCHITECTURE.md`) |
| The table owner | Someone with the owner's rights can `TRUNCATE` a table or drop a trigger. Production's database user should be the only holder of those rights, and nobody should use it by hand - `WORKFLOW.md`, "Migrations" |
| Application logs | `LOGGING.md`'s JSON lines go to CloudWatch with their own retention (`DEPLOY.md`). They are for operations; the activity log is the record |
| A screen for the whole log | A lead's entries with no row of their own are on its timeline, labelled `LOG` (`TIMELINE.md`, "Log entries"); sign-ins, account changes and DNC history have no screen and are queried in the database ("Reading the log") |
| Reading | Who opened which lead is not recorded, only who acted on it |

## Testing

| What | Where |
|---|---|
| A lead picked up and released, a reply read, a note, an outcome, a call back booked, moved, done and reopened, a call started, ended and refused, a block and its release - the poller's block of an opted-out arrival included - a bucket's calls switch, Seri's since B58 - each bucket's two joined by 044 kept - a sign-in; nothing recorded when nothing changed; the log and the archive refuse edits and deletes; a lead with history cannot be deleted | `scripts/activity-live-check.ts` |
| `call.incoming`, `call.missed`, `call.taken`, `call.answered_by`, `call.recorded`, `call.transcribed`, `call.transcript_failed`; the callback a missed call books and what finishes it (`called_back`, `answered`); `lead.picked_up` with `via: 'call_back'` | `scripts/calls-live-check.ts` |
| An agent's own text: `sms.sent` with the take-over, `sms.failed`, `sms.blocked` - for a blocked number and for one with no permission to be texted; `callback.done` with `texted_back` | `scripts/agent-sms-live-check.ts` |
| An automated text refused for a blocked number: `sms.blocked` by nobody | `scripts/lead-texts-live-check.ts` |
| The robot's calls: `call.transferred`, `call.held`, `lead.picked_up` with `via: 'transfer'`, a stop's `dnc.blocked`; `call.refused` with `bucket_off` | `scripts/auto-calls-live-check.ts` |
| Seri's result on a call to us (F18): her `callback.booked` for a lead and a list customer, a list customer's stop's `dnc.blocked` and `list_customer.stopped`; `call.missed` with no missed-call `callback.booked` beside it | `scripts/calls-live-check.ts` |
| An arrival: every change refused but filling `moved_at` once, every delete refused, and the lead it names kept | `scripts/arrivals-live-check.ts` |
| `auto_calls.switched_on`; `call.ended` with `no_webhook` | `scripts/auto-dial-live-check.ts` |
| `calls.availability_changed` | `scripts/presence-live-check.ts` |
| A bucket's groups: each of the five recorded by nobody, the command's too; a look whose write fails records none of its changes | `scripts/activity-live-check.ts`; each `detail` in depth, `scripts/bucket-groups-live-check.ts` |
| A bucket's texts switch: `bucket.switched` with `which: 'texts'` by nobody from the command, by the superadmin from the website; none when unchanged; two at once, one record | `scripts/activity-live-check.ts` |
| 046 deleting the old checkpoint only once a `bucket.switched_over` record keeps it | `scripts/retire-checkpoint-upgrade-check.ts` |
| `callback.taken` | `scripts/queue-live-check.ts` |
| Seri's part: `ai_agent.started`, `ai_agent.ended`, `ai_agent.reconnected`, her `callback.booked` | `scripts/ai-agent-live-check.ts`, and `npm run e2e` |
| What Seri heard filling the record: `lead.details_saved` and `list_customer.details_saved` by Seri, naming the call; her booking's `callback.done` for the missed call's, `seri_booked` | `scripts/details-heard-live-check.ts`, `scripts/callbacks-live-check.ts` |
| The claim race still holds with the record in the statement | `scripts/claims-live-check.ts` |
| `auth.sign_in_failed`, `auth.signed_out`, `auth.password_changed`, `user.created`, `user.updated`, `user.password_reset` - proved only here, through the routes' recorder with no database - and that no password is ever recorded | `src/api/__tests__/activity.test.ts` |
| The archive: kept for an ignored request, not for a wrong token | `src/api/__tests__/webhooks.test.ts`, `calls.test.ts` |
| The timeline shows a log entry once, not twice | `scripts/timeline-live-check.ts` |
| The wording on screen | `frontend/src/components/Timeline.test.tsx` |
| `list.uploaded` - and nothing, neither list nor record, when the upload fails part-way | `scripts/call-lists-live-check.ts` |
| `list.started`, `list.paused`, `list.resumed`, `list.cancelled` - and nothing for a refused move | `scripts/call-lists-live-check.ts` |
| `list.done` - only once nobody is left | `scripts/list-dial-live-check.ts` |
| `list_customer.settled` once a call, `list_customer.stopped` - each in its write's transaction | `scripts/list-dial-live-check.ts`; from every path that ends a call, once, `scripts/list-calls-live-check.ts` (C16) |
| `list_customer.form_sent`, `list_customer.form_failed`; a blocked form text's `list_customer.stopped` | `scripts/list-calls-live-check.ts` |
| `list_customer.form_filled`, `list_customer.form_refused` - and nothing kept of a submission whose record fails | `scripts/call-lists-live-check.ts` |
| `list_call.pressed` | `scripts/list-calls-live-check.ts` |
| `list_customer.note_added` - and no note kept when its record fails | `scripts/call-lists-live-check.ts` |
| `list_customer.status_set` with what it replaced - and no status or block kept when its record fails; Remove's `dnc.blocked` naming the customer; `list_customer.email_checked`, `list_customer.details_saved` | `scripts/call-lists-live-check.ts` |
| `list.lines_changed` | `scripts/call-lists-live-check.ts` |
| `list.downloaded`, with who and how many rows, and the columns when some were picked; none for no such list | `scripts/call-lists-live-check.ts` |
| `list_calls.switched` by 051 over production's shape, once, every other setting and record as it was; none for a server already on | `scripts/call-lists-upgrade-check.ts` |
| `dev.test_reset` | No test: the scripts that write it run only on a laptop |

## Reading the log

```sql
-- Everything that happened to a lead, in order.
SELECT a.at, u.name AS who, a.action, a.detail
FROM activity_log a LEFT JOIN users u ON u.id = a.actor_id
WHERE a.lead_id = 42 ORDER BY a.id;

-- Who held a lead, and for how long.
SELECT s.name AS agent, (a.detail->>'heldSince')::timestamptz AS from_time, a.at AS to_time
FROM activity_log a JOIN users s ON s.id = a.subject_user_id
WHERE a.lead_id = 42 AND a.action = 'lead.released' ORDER BY a.id;

-- Every text EZ Texting sent us from one number, as received.
SELECT received_at, payload FROM webhook_events
WHERE source = 'eztexting' AND payload->>'fromNumber' = '16025550147' ORDER BY id;
```

## Decisions

| Decision | By | Date |
|---|---|---|
| Nothing may be lost: whatever action happens, all of it is tracked - every action a row in the activity log, written with the action, and nothing overwrites the only record of something | Jeel | 2026-10-01 |
| Every inbound webhook is kept as received, and a lead with history cannot be deleted | Jeel | 2026-10-01 |

## How to add an entry

1. Add the action to `ACTIVITY_ACTIONS` in `backend/src/core/activity.ts` first, so
   the vocabulary stays in one place and a typo is a compile error.
2. Write its row in the same statement or transaction as the action
   (`recordActivity`, or the activity insert inside the statement), recording only
   what changed, with whatever the action overwrites in `detail`. Never a password,
   a token or a message body.
3. Prove it in the live check of its area - or, for an account action, in
   `src/api/__tests__/activity.test.ts` - and add it to "Testing".
4. In the same commit: its row in "The actions", and a History line.

## History

- 2026-12-29 · `bucket.switched`: the calls switch is Seri's calls to its leads only (F47, F48) · docs read against the code
- 2026-12-27 · `permission.caught_up` · F30
- 2026-12-27 · Seri's next-day call: `call.started` and `call.refused` with `callBackOf`, in the transaction that decides it · F26
- 2026-12-27 · `call.caller_named`; a hidden number's `call.incoming` with `to: 'seri'` · F24
- 2026-12-27 · `call.to_seri` with `via: 'transfer'` - she comes back on her own call · F23
- 2026-12-27 · `call.to_seri` for a list customer's 1 handed to Seri, with `via` · F22
- 2026-12-27 · A transfer from Seri on a call to us: `call.taken` and `lead.picked_up` by the claim, her result `transferred` or `transfer_missed` on the call, a callback's `callback.booked` · F21
- 2026-12-27 · `call.to_seri` · F20
- 2026-12-27 · `call.incoming` with `to: 'seri'` for a call to us handed to her, nobody to ring - not `call.missed` · F19
- 2026-12-27 · Seri's result on a call to us - a lead's or a list customer's - kept with the call (`script_result`), her callback `callback.booked`, a list customer's stop `dnc.blocked` and `list_customer.stopped`, each in her result's transaction · F18
- 2026-12-26 · Add-only tables: `call_details_heard` · F13
- 2026-12-26 · `ai_agent.started`, `ended` and `reconnected` for her comeback, `back` · F10
- 2026-12-26 · `lead.details_saved` and `list_customer.details_saved` by Seri; `callback.done` because Seri booked one · F15
- 2026-12-26 · `callback.booked` and `callback.done` for a list customer's callback · F08
- 2026-12-26 · `calls.availability_changed`'s `missed_ring`; `call.incoming`'s `ownerOff` · F06
- 2026-12-26 · `call.refused`'s `no_permission`, for a lead's and a list customer's automated call · F04
- 2026-12-26 · `sms.blocked` for a number with no permission to be texted, saying so · F02
- 2026-12-26 · Add-only tables: `contact_permissions` · F01
- 2026-12-24 · `call.outcome_corrected`, written by migration 056 · E12
- 2026-12-24 · `call.started` and `call.refused` for a rep's call to a list customer, `direction: outbound` · E11
- 2026-12-23 · `call.missed`: `newLead` only beside `because: 'no_agent'`, where it said "as on `call.incoming`" · docs check
- 2026-12-22 · `call.incoming`: who leaves no `calls` row now - a hidden number, or a list customer whose list call is under way · docs audit, Phase 10
- 2026-12-22 · `call.incoming`, `call.missed` and `call.taken` name a call-list customer calling back · E09
- 2026-12-22 · `call.incoming` and `call.missed`: `payPerCall` gone with the pay-per-call numbers; `newLead` stays · E08
- 2026-12-22 · `lead.details_saved` · E06
- 2026-12-22 · `call.incoming` and `call.missed`: `newLead` when a call to a pay-per-call number made the lead · E04
- 2026-12-22 · `call.incoming` and `call.missed` name the bucket of a pay-per-call number dialled, `payPerCall` · E01
- 2026-12-20 · `list.downloaded` names the columns when a download picked some · C30
- 2026-12-17 · `list_calls.switched`: migration 051 turning list calls on with Phase 9's deploy, with the value it replaced · C29
- 2026-12-17 · `dnc.blocked`: a rep's Remove from list (`list_removed`) and its actor; the switch-over's section named as it is now · audit
- 2026-12-16 · `list.lines_changed`: the lines alone - the caller's name is Seri's on every list, no longer changed · Jeel, C28's walk
- 2026-12-16 · `bucket.voice_changed`: migration 050's move of every bucket on Kore to Leda, each with the voice it replaced · Jeel, C28's walk
- 2026-12-16 · `list.downloaded`, in the read's transaction · C25
- 2026-12-16 · `list_customer.status_set`, `list_customer.email_checked`, `list_customer.details_saved`; Remove's `dnc.blocked` names the list customer · C24
- 2026-12-16 · `list_customer.note_added`, in the note's own statement · C22
- 2026-12-15 · `list_customer.form_filled`, `list_customer.form_refused` · C18
- 2026-12-15 · `list_customer.form_sent`, `list_customer.form_failed` · C17
- 2026-12-15 · `list_customer.settled` written in the call's own transaction, from every path that ends it · C16
- 2026-12-15 · `list_call.pressed` · C15
- 2026-12-15 · `call.transferred` for a list customer's call · C13
- 2026-12-15 · `call.started` and `call.refused` for a list customer's call · C12
- 2026-12-15 · `list.done` · C11
- 2026-12-15 · `list_customer.settled`, `list_customer.stopped` · C10
- 2026-12-15 · `list.started`, `list.paused`, `list.resumed`, `list.cancelled` · C08
- 2026-12-15 · `list.uploaded`, in the upload's transaction · C07
- 2026-12-15 · `list.lines_changed`: a list's lines and caller's name, from and to · C09
- 2026-12-15 · A record can name a list customer (`list_customer_id`): `recordActivity`'s `listCustomerId`, `activityInsertWithCustomerSql` for every record copied from a call, `blockNumber`'s caller · C04
- 2026-12-15 · `list_customer_details` add-only; `list_texts` written once from `sending`, never deleted · C03
- 2026-12-15 · `call_lists` and `list_customers` never deleted, the file's values and a form's code kept; `list_customer_notes` add-only; `activity_log.list_customer_id`, written by nothing until C04 · C01
- 2026-12-12 · The switch-over's two actions and `bucket.group_set` with `via: environment` written by nothing since B55 - past rows kept; 046 deletes the checkpoint row only once `bucket.switched_over` keeps its value · B55
- 2026-12-06 · `bucket.switches_joined`: each bucket's calls switch and Seri's, as they were, kept by migration 044 as it joins them; `ai_agent.switched` no longer written - her calls are `bucket.switched`, `which: 'calls'` · B58
- 2026-12-04 · `bucket.switched` also from Admin > Configuration's Texts and Calls cards, with the superadmin as actor and `via: 'website'` · B32
- 2026-12-03 · `bucket.switched` also for a bucket's texts, `which: 'texts'` · B26
- 2026-12-03 · `bucket.switch_over_moved`, `bucket.switched_over`: the switch-over, and the old checkpoint kept · B25
- 2026-12-03 · `bucket.group_set`, `bucket.in_app_group_created`, `bucket.group_renamed`, `bucket.group_missing`, `bucket.group_found`: a bucket's EZ Texting groups · B21
- 2026-12-02 · `call_answers` holds the answers of past robot calls only - nothing writes it since the robot's script was removed; `no_caller` means Seri is not taking the call · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · `ai_agent.switched` names its bucket, `bucketId`: Seri's switch is per bucket · B35
- 2026-11-30 · `ai_agent.started` keeps the pack's key, `knowledgeKey` · B36
- 2026-11-30 · `call.refused` says `no_caller` where it said `no_script`: a bucket with no script is called when Seri is on · B53
- 2026-11-30 · `bucket.switched`, a bucket's robot calls switched on or off, with the start it replaced; `call.refused` with `bucket_off` · B34
- 2026-11-28 · `outcome.set` keeps `reason`, why the lead was closed · nothing may be lost: the reason is recorded with the action, in the same transaction · B04
- 2026-11-27 · Rewritten as a reference: the actions table checked against `ACTIVITY_ACTIONS` - 41 actions, not 40; every action said to be proved by a test, but `dev.test_reset` is not, and now says so; the screen's `LOG` entries handed to `TIMELINE.md`; counts dropped · D10
- 2026-11-24 · `ai_agent.switched` also from the Seri card on Admin > Configuration, with the superadmin as actor and `via: 'website'`
- 2026-11-23 · `dev.test_reset`: the dev scripts wrote with no record, and the number move overwrote the only record of the number a lead had · review Q9
- 2026-11-23 · `callback.taken` also for a call back whose agent was deactivated, with `from` · review D2
- 2026-11-23 · The archive described as the body our server read, written back as JSON - it had said "the text that arrived" · review R13
- 2026-11-23 · Each check named with the actions it proves; `sms.sent`, the agent's `sms.blocked` and `call.transcript_failed`, proved by no live check, now are; the six account actions proved through the routes' recorder · review R4
- 2026-11-22 · `sms.failed` written in the same statement as the failed message - it was two writes · review M12
- 2026-11-22 · An automated text refused for a blocked number recorded as `sms.blocked` by nobody · review M41
- 2026-11-22 · `reply.read` also when an outcome clears the unread reply · review M20
- 2026-11-13 · `ai_agent.reconnected`: a call of Seri's picked back up when the line drops
- 2026-11-12 · `callback.taken`, a call back Seri booked taken by the first to pick the lead up · A16
- 2026-11-12 · `callback.booked` for a call back Seri booked, with no actor · A15
- 2026-11-12 · `ai_agent.ended` with `twilio_failed`, written by `/auto/ai-after` · A14
- 2026-11-12 · `ai_agent.started` and `ai_agent.ended`, the relay's own endings included · A10, A11, A12
- 2026-11-11 · `ai_agent.switched`, from the server command · A01
- 2026-10-29 · `call.ended` with `reason: not_placed` - an account problem does not use up the lead's call · T28
- 2026-10-24 · `call.taken`, and `call.incoming` and `call.missed` for a lead calling back whom nobody owns · T19
- 2026-10-24 · `auto_calls.switched_on`, and `call.ended` with `no_webhook` · T20
- 2026-10-24 · `call.answered_by` on an automated call is what the voicemail message acted on · T18
- 2026-10-22 · `call_offers`: ended once, never deleted · T17
- 2026-10-21 · `call.held` · T16
- 2026-10-20 · `call.transferred`, and `lead.picked_up` with `via: 'transfer'`; `calls.availability_changed` with `missed_transfer` · T15a, T15c
- 2026-10-19 · `dnc.blocked` for a stop said on the automated call, by the system, once · T13
- 2026-10-18 · Automated calls' `call.started`, `call.ended` and `call.refused`, with no actor; `calls.availability_changed`; `call_answers` add-only; `users.ringable_until` deliberately not recorded · T9, T10, T12
- 2026-10-08 · The Release button replaces Back to queue as what releases a lead
- 2026-10-05 · `conversation_answers` add-only · migration 012
- 2026-10-02 · `call.answered_by`, `call.recorded`, `call.transcribed`, `call.transcript_failed`
- 2026-10-01 · Built: `activity_log`, `webhook_events`, the add-only triggers, and leads that cannot be deleted with their history (migration 006). Most records were already permanent - every text, call, note and outcome is a row nothing edits - but three things were lost: **who held a lead, and when** (pick up and release overwrite `leads.assigned_to` and `assigned_at`, so after a release nothing said Maya held the lead from 2:00 to 2:40); **a callback's original time** (rescheduling overwrites `callbacks.scheduled_at`, reopening clears `done_at`); and **an earlier block** (re-blocking a number reuses its row, replacing when and why it was first blocked and that it was ever released). Three things were never captured at all: who signed in, who changed an agent's account, and what EZ Texting and Twilio actually sent - only what we made of it. A contact arriving already opted out left no record until that day. Texts, calls, notes, outcomes, callbacks and conversations had pointed at their lead with `ON DELETE CASCADE` · Jeel: data is kept as proof
