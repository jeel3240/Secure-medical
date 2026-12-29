# Logging and health

Every line the api and the worker write is one JSON object, so whatever collects
the logs can query them by field instead of matching substrings: `info` on stdout,
`warn` and `error` on stderr. The logger is `backend/src/lib/log.ts`; on the server
the lines go to CloudWatch (`DEPLOY.md`). **Never log a phone number, a message
body, a name, a password, a token or the EZ Texting credentials** - logs leave the
machine and are kept for months, and a lead id is enough to find the row. It is the
one rule here that is not a preference, and the logger enforces it. This doc lists
every event, and the health endpoints.

## The line

```json
{"ts":"2026-09-23T10:04:11.204Z","level":"info","event":"poll.tick","svc":"worker",
 "fetched":2,"inserted":1,"skipped":1,"suppressed":0,"openers":1,"ms":336}
```

```ts
log.info('poll.tick', { fetched: 2, inserted: 1, ms: 336 });
log.error('sms.failed', { leadId, key, err: errText(err) });
```

| Field | What |
|---|---|
| `ts` | When, ISO 8601, UTC |
| `level` | `info`, `warn` or `error`. An alarm on `level=error` is the cheapest useful alarm there is, which is why `warn` and `error` go to stderr - what most collectors alert on |
| `event` | A dotted name from "Events in use" - the field everything is grouped by |
| `svc` | `api` or `worker`, worked out from the entry point; `SERVICE_NAME` wins when set (`ENVIRONMENT.md`). Not an env var by default: one that has to be set in every compose file is one that will be missing from one of them |
| anything else | The call site's. Identifiers go in their own fields - `leadId`, `callId`, `conversationId` - so one lead's history can be pulled out of a day's logs. Undefined values are dropped |
| `err` | `errText(err)`: an Axios `response.data` - where EZ Texting puts the reason - or else the message. Never the stack, which can carry a message body inside an interpolated string |

## Redaction

`redact()` runs on every line before it is written.

| What | How |
|---|---|
| A forbidden field name | `phone`, `fromNumber`, `toNumber`, `number`, `body`, `message`, `text`, `name`, `firstName`, `lastName`, `email`, `customerId` - a list customer's id in the client's own system (C07) - `formCode` and `formLink` - whoever holds one opens a customer's form (C17) - `password`, `token`, `secret`, `authorization` and the EZ Texting credentials, in any case - and any name ending in `password`, `secret`, `token`, `key` or `phone` (`apiKey`, `accessToken`, `leadPhone`). Replaced with `[redacted]` rather than dropped: a field that vanishes is harder to debug than one plainly hidden. One level deep into plain objects |
| Allowed despite the suffix rule | `key` - which text an `sms.*` event is about, the field those events group by - and `eventKey`, `settingKey` |
| A number inside a text | Any E.164 number (`+16025550123`) in any string logged - an error's message above all - becomes `[redacted phone]`: a field's name cannot see into a sentence. Our own ids have no `+` and are kept |
| An `Error` | Reduced to its message, with numbers redacted |
| The EZ Texting webhook's path, and a list customer's form's | `http.unhandled` logs them as `/api/webhooks/eztexting/:token` and `/api/form/:code`, never the secret token nor the form's code, which opens a customer's form (`loggablePath`, `api/http.ts`, C18) |

## Events in use

Every `log.info`, `log.warn` and `log.error` in `backend/src`. A line carries
`leadId`, `callId` or `callSid`, never a number; what was said or heard is in the
database, never here.

### The api and the worker starting

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `api.started` | info | The api is listening: `port`, `calling` (`on`, `off` or `incomplete`), `autoCalls` (`on` or `off`), `knowledge` - each of Seri's knowledge packs and its version, `antibiotics approved-2026-12-26` (B40) | `api/index.ts` |
| `api.refused_start` | error | The api will not start: `reason` - `weak_jwt_secret`, `no_webhook_token` or `twilio_incomplete` (with `missing`, the settings not set) in production (`api/startup-checks.ts`); or, in any environment, `ai_knowledge_invalid`, one line per problem in a knowledge pack of Seri's with the `pack` and the `problem`, its file and field (`ai/knowledge.ts`); or `ai_pack_unknown`, a bucket naming a pack not compiled in, with the `bucketId` and the `pack` (B36) | `api/index.ts` |
| `api.packs_unchecked` | warn | The database did not answer as the api started, so the buckets' knowledge packs were not checked against the ones compiled in; it starts all the same: `err` (B36) | `api/index.ts` |
| `api.stopping` | info | Docker's SIGTERM, or SIGINT: `signal`, and `seriCalls` - the calls with Seri whose line is handed back to Twilio to reconnect (`AI-AGENT.md`, "When the line drops") | `api/index.ts` |
| `calling.off` | warn | At start, Twilio set up only partly outside production: `reason: incomplete_settings`, `missing` | `api/index.ts` |
| `auto_calls.off` | warn | At start: `AUTO_CALLS` said something other than `on` or `off` (`reason: unknown_value`, with the `value`), or `on` without calling set up (`reason: calling_off`) | `api/index.ts` |
| `worker.started` | info | `autoCalls`: whether this worker places automated calls | `worker/index.ts` |
| `auto_calls.test_numbers_invalid` | warn | Once at start: the `count` of `AUTO_CALL_TEST_NUMBERS` entries that are not E.164, left out | `worker/index.ts` |
| `auto_calls.switch_not_recorded` | error | The worker could not record whether it starts with automated calls on; it carries on | `worker/index.ts` |
| `worker.another_running` | warn | Another worker holds the cycle's lock, so this one skips - logged once until that changes | `worker/index.ts` |
| `worker.cycle_failed` | error | The lock could not be asked for - the database not answering; the next tick tries again | `worker/index.ts` |

### Polling, expiry and first questions

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `bucket.group_renamed` | warn | One of a bucket's groups carries a new name on the account; the bucket follows it: `bucketId`, `which` (`main` or `in_app`), `groupId`. The names are in the activity log | `worker/index.ts` |
| `bucket.group_missing` | error | One of a bucket's groups is gone from the account: `bucketId`, `which`, `groupId`. Health is degraded until it is back or another is set | `worker/index.ts` |
| `bucket.group_found` | info | A group recorded gone is listed again: `bucketId`, `which`, `groupId` | `worker/index.ts` |
| `bucket.groups_check_failed` | error | The look at the groups failed - EZ Texting not read, or the database: `err`. Nothing changed; the next cycle looks again, and the poll goes on meanwhile | `worker/index.ts` |
| `poll.tick` | info | One line per bucket read (B24) - none with no bucket to read, and none for a bucket with its texts off (B26): `bucketId`, `fetched` (listed for its main group's name), `inserted` (new people, started), `returned` (people we hold, started again - B23), `noted` (an arrival and nothing more: held, a wrong number, mid-flow - B23), `skipped` (not in the group by its id, or listed twice), `lagging` (listed in the main group but moved out of it - the list lags behind a move: out of it read alone; B56), `suppressed` (blocked), `openers` (first questions sent), `moved` (to the in-app group - just taken in, or a move retried), `settled` (unmoved arrivals of people no longer in the group), `failed` (people not taken in or not moved), `whole` (every page read), `ms` - `POLLER.md`, "Reading the log" | `worker/index.ts` |
| `poll.contact_failed` | error | One person could not be taken in; the rest of the poll goes on, and they are read again next poll, still in the group (`POLLER.md`, "Why each piece is there"): `bucketId`, `createdAt` - when EZ Texting listed them - and `err`. Never their phone or name | `worker/poller.ts` |
| `poll.move_failed` | error | A person taken in could not be moved to the in-app group - EZ Texting refused the move: `bucketId`, `leadId`, `err`. Their arrival stays unmoved, so the next poll retries the move alone - no second arrival or text (B24) | `worker/poller.ts` |
| `poll.bucket_failed` | error | One bucket could not be read - its group's read failed, or its in-app group could not be found or made: `bucketId`, `err`. Its people wait in its group; the next bucket is read | `worker/poller.ts` |
| `poll.rate_limited` | warn | A 429 stopped the poll - the account's 200 requests for the minute spent: `ms`. The buckets after the last `poll.tick` were not read this cycle; a person whose move was refused has it retried next cycle (B24) | `worker/index.ts` |
| `poll.failed` | error | A poll failed as a whole, with no `poll.tick` - the database would not give the buckets to read, or the read could not be recorded (`ezt_last_read_at`): `err`. Everyone waits in their group; the next cycle reads them | `worker/index.ts` |
| `conversation.expired` | info | Only when the sweep expired some: `expired`, `ms` | `worker/index.ts` |
| `expiry.failed` | error | The sweep failed, `err` | `worker/index.ts` |
| `opener.retry` | info | One line per pass that had something due: `due`, `sent`, `failed`, `unconfirmed` (timed out, perhaps delivered - taken as sent), `abandoned`, `tooOld`, `ms` (`OPENERS.md`, "Retrying a failed opener") | `worker/index.ts` |
| `opener.retry_failed` | error | The retry pass failed, `err` | `worker/index.ts` |
| `opener.gave_up` | warn | Once, at the failed attempt that reaches the limit: that lead will never get its first question. `attempts` | `worker/retry-openers.ts` |

### Texts

Which text a line is about: the first question logs `key: question_1` - the
opener's name in the logs, though its words come from the lead's flow; a text sent
after a reply logs `flow`, the flow's key (`antibiotics`), since one text can carry
a reply and the next question; the text after a missed call logs
`key: message_missed_call`, and the link a lead said yes to on the automated call
`key: call_link_text` (`db/lead-texts.ts`).

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `sms.sent` | info | A text went out: `eztMessageId`, with `key` or `flow`; `retry` on a retried first question | `worker/poller.ts`, `worker/retry-openers.ts`, `api/reply-flow.ts`, `db/lead-texts.ts` |
| `sms.failed` | error, warn | A text did not go out: `blocked` when refused for a blocked number or one with no permission to be texted, `err`; `agentSms: true` for an agent's own. **At `warn` for the missed-call text and the call's link**, a real refusal by EZ Texting included - an alarm on `level=error` alone does not catch them | `worker/poller.ts`, `worker/retry-openers.ts`, `api/reply-flow.ts`, `db/agent-sms.ts`, `db/lead-texts.ts` |
| `sms.no_permission` | info | The missed-call text or the call's link not sent: the lead may not be texted - one who called us (`PERMISSIONS.md`). `leadId`, `key`. Nothing tried, no message kept | `db/lead-texts.ts` |
| `permission.caught_up` | warn | The worker wrote grants an event should have written and did not (F30, `PERMISSIONS.md`, "Caught up"): `arrivals`, `listCustomers`, `pressed2` - how many events of each. Expected once after Phase 11's deploy; after that, a writer forgot its grant | `worker/index.ts` |
| `permission.catch_up_failed` | error | Catching up the grants threw: `err`. The rest of the cycle goes on; the next cycle tries again | `worker/index.ts` |
| `sms.unconfirmed` | warn | A send to EZ Texting timed out: it may or may not have gone. Not retried, and the only line for it - no `sms.failed` beside it, nor `opener.gave_up` on the last try | `db/outbound.ts` |
| `sms.no_template` | error | No words to send - no active flow question, or no missed-call or link text: `key` | `worker/poller.ts`, `db/lead-texts.ts` |
| `sms.name_dropped` | info | A first name too long for one segment, sent as "there" instead | `worker/opener.ts` |
| `sms.record_failed` | error | A send could not be written down: `sentAnyway: true` when it went out and only its EZ Texting id is missing | `db/outbound.ts`, `db/failed-sends.ts` |

### Replies from EZ Texting

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `webhook.rejected` | warn | A request on a wrong path token: `reason: bad_token` | `api/webhooks.ts` |
| `webhook.ignored` | info, warn | Answered 200 and left, with `reason`: `wrong_type` (info), `missing_fields` and `bad_fields` - a field of the wrong kind (warn), and the ones `WEBHOOKS.md` lists - `no_lead`, `duplicate` | `api/webhooks.ts` |
| `webhook.failed` | error | The handler failed, `err`; EZ Texting will retry | `api/webhooks.ts` |
| `conversation.advanced` | info | Only when the reply produced a text to send: `status`, `step`, `score`, `tier`, `parts` (how many pieces the text had), `sent` | `api/webhooks.ts` |
| `conversation.expiry_not_moved` | error | A text went out but its reply window could not be saved | `api/reply-flow.ts` |
| `reply.before_our_text` | info | A reply arrived before the text it would answer had gone out, and was not counted; `forPerson: true` when that text has been unsent for over two minutes and the lead was flagged instead (`STATE-MACHINE.md` rule 2c) | `api/reply-flow.ts` |
| `dnc.blocked` | info | A STOP blocked a lead's number: `suppressed` | `api/webhooks.ts` |
| `dnc.released` | info | A START lifted a block; `hasLead: false` for a number we hold no lead for | `api/webhooks.ts` |

### Browser calling, incoming calls, Twilio

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `call.token_issued` | info | A browser got its call token: `userId` | `api/calls.ts` |
| `call.started` | info | An agent's call was placed: `agentId`, `leadId` - or `listCustomerId`, a list customer's from their page (E11) - `callSid` | `api/twilio-webhooks.ts` |
| `call.refused` | warn | An agent's call was not placed: `reason`, with `leadId` or `listCustomerId` (`TWILIO.md`) | `api/twilio-webhooks.ts` |
| `call.failed_to_start` | error | The database failed as a call started: `leadId` or `listCustomerId` | `api/twilio-webhooks.ts` |
| `call.finished` | info | A call's end was saved: `outcome` - what was saved, `missed` for a call to us no person took, `voicemail` for a machine; null when nothing was (a repeat report) - `reported`, what Twilio said (F35), `durationSec`, `recorded`, `missed` - a missed-call text to send | `api/twilio-webhooks.ts` |
| `call.answered_by` | info | Twilio's verdict on who picked up: `answeredBy`, `recorded` | `api/twilio-webhooks.ts` |
| `call.recorded` | info | A recording is ready: `recordingSid`, `durationSec`, `saved` | `api/twilio-webhooks.ts` |
| `call.incoming` | info | A lead rang us: `leadId` and the `agentId` rung; or `ring: 'group'` and `rung`, how many, when everyone free rang for a lead nobody owns; or `missed: true` and `known` when nobody could be rung; or `to: 'seri'` with the `callId` when nobody could be rung and Seri took it (F19). A call-list customer calling back: `listCustomerId`, with `ring` and `rung`, or `missed` | `api/twilio-webhooks.ts` |
| `call.incoming_failed` | error | The database failed on an incoming call | `api/twilio-webhooks.ts` |
| `call.missed_not_recorded` | error | A missed call's end could not be saved | `api/twilio-webhooks.ts` |
| `call.ring_missed` | info | An agent let a call to us ring out: `callId`, `agentId`, `switchedOff` - whether their switch went off (F06) | `api/twilio-webhooks.ts` |
| `call.rings_unread` | warn | Twilio could not say how each ring of a call to us ended, so nobody was switched off: `callId` (F06) | `api/twilio-webhooks.ts` |
| `call.switch_off_failed` | error | Switching off an agent who let a call to us ring out threw: `callSid`, `err` (F06) | `api/twilio-webhooks.ts` |
| `call.missed_text_failed` | error | The missed-call text, sent after Twilio had the line, threw: `leadId`, `err` (F05) | `api/twilio-webhooks.ts` |
| `call.missed_line_failed` | error | The missed-call line could not be read, so the caller heard the neutral one: `leadId`, `callSid` (B33) | `api/twilio-webhooks.ts` |
| `call.to_seri` | info | A ring run out, the caller there, handed to Seri: `callId`, `rang` - the agent it rang alone, null for everyone free (F20) | `api/twilio-webhooks.ts` |
| `call.seri_hand_over_failed` | error | Handing a rung-out call to Seri threw: the line and today's end. `callSid`, `err` (F20) | `api/twilio-webhooks.ts` |
| `call.seri_unavailable` | warn | A call to us handed to Seri, nobody to ring, but her greeting not to be had - its pack or her key gone a moment before, never the Calls switch (F47): the goodbye, and a callback due now. `callId` (F19) | `api/twilio-webhooks.ts` |
| `call.seri_answer_failed` | error | Handing a call to us to Seri threw: the goodbye all the same. `callId`, `err` (F19) | `api/twilio-webhooks.ts` |
| `auto_call.seri_back` | info | Her own call's yes nobody took: she comes back on the line - `callId` (F23) | `api/twilio-webhooks.ts` |
| `auto_call.seri_back_failed` | error | Bringing her back threw: today's busy line. `callId`, `err` (F23) | `api/twilio-webhooks.ts` |
| `auto_call.list_to_seri` | info | A list customer's 1 nobody took handed to Seri: `callId`, `via` - `press_1`, `ring`, `hold` (F22) | `api/twilio-webhooks.ts` |
| `auto_call.list_to_seri_failed` | error | Handing it to her threw: today's busy line. `callId`, `err` (F22) | `api/twilio-webhooks.ts` |
| `call.seri_transfer` | info | Her yes on a call to us rung: `callId`, `rung` - how many - and `holderFirst`, the lead's own agent alone (F21) | `api/twilio-webhooks.ts` |
| `call.seri_transferred` | info | Her transfer on a call to us taken and over: `callId` (F21) | `api/twilio-webhooks.ts` |
| `call.seri_back` | info | Nobody took her transfer: she comes back on the call - `callId` (F21) | `api/twilio-webhooks.ts` |
| `call.seri_back_failed` | error | Her comeback, or the transfer's end, threw: the goodbye, or the call ends quietly. `callId`, `err` (F21) | `api/twilio-webhooks.ts` |
| `call.seri_after` | info | The end of Seri's part of a call to us (F18): `callId`, Twilio's `status` (`ended`, `failed`, `completed`), the `action` carried out (null: she ended with none), `hungUp`, Twilio's `errorCode` on a failure, `why` for a fallback | `api/twilio-webhooks.ts` |
| `call.seri_callback_booked` | info | Her callback on a call to us was booked: `callId`, `callbackId`; `because: 'seri_failed'` for the one due now when she failed (F18), `'transfer_missed'` when her transfer rang out twice (F21) | `api/twilio-webhooks.ts` |
| `call.unknown_seri_call` | warn | `/incoming/seri-after` named a row that is not a call to us she could take, on that CallSid: the call ends quietly. `path`, `callId` (F18) | `api/twilio-webhooks.ts` |
| `call.seri_after_failed` | error | `/incoming/seri-after` threw - the call ends quietly: `callId`, `err` (F18) | `api/twilio-webhooks.ts` |
| `call.ring_not_taken` | warn | A ring to everyone free that Twilio said `completed` but nobody took - its only accept refused: a missed call. `dialStatus` | `api/twilio-webhooks.ts` |
| `call.taken` | info | Someone accepted a call that rang everyone free: `agentId`, `leadId`, `tookOverFrom` when the lead was someone else's - or `listCustomerId` for a call-list customer's call back (E09) | `api/twilio-webhooks.ts` |
| `call.take_refused` | warn | A second accept, or an account deactivated: `reason` - `taken`, `inactive`, `not_found` | `api/twilio-webhooks.ts` |
| `call.unknown_take` | warn | An accept naming no lead's call, or another server's browser: `parentSid`, and `toBrowser` - whether Twilio's `To` was a browser name at all, never its value, which can be a phone number | `api/twilio-webhooks.ts` |
| `call.take_failed` | error | The database failed as someone accepted; they are connected anyway | `api/twilio-webhooks.ts` |
| `call.end_not_recorded` | error | A ring taken whose end could not be saved - or a call to us Seri could take, at `/incoming/seri-after` (F18) | `api/twilio-webhooks.ts` |
| `call.closed_late` | warn | A call whose end never came, ended from Twilio's record 15 minutes or more after it started - a call to us 2, ended by who took it (E12) (`TWILIO.md`, "Calls whose end never came"): `callId` | `api/left-open.ts` |
| `call.close_late_failed` | error | One that could not be ended so: `callId`, `err` | `api/left-open.ts` |
| `call.left_open_watch_failed` | error | The whole look for such calls failed | `api/left-open.ts` |
| `twilio.webhook_rejected` | warn | A request whose signature failed: `reason: bad_signature`, `path`. Usually `PUBLIC_URL` is not the address Twilio calls | `api/twilio-webhooks.ts` |
| `twilio.archive_failed` | error | A webhook could not be archived (`AUDIT.md`); the call goes on | `api/twilio-webhooks.ts` |
| `twilio.request_failed` | warn | A request to Twilio about a live call failed: `what` (`transfer_rings`, `incoming_rings`, `recheck_hold`, `send_to_offer`, `replace_call`, `call_end`), and Twilio's `status` and `code` - never its message, which can quote a number | `integrations/twilio-calls.ts` |

### Automated calls

The robot's calls and voicemail are `AUTO-CALLS.md`'s; Seri's part `AI-AGENT.md`'s; the transfer and the hold line `AUTO-CALL-TRANSFER.md`'s.

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `auto_call.placed` | info | Twilio took the call: `leadId` - or `listCustomerId` for a list customer's (C12) - `callId`, `callSid` | `worker/place-auto-call.ts` |
| `auto_call.call_back_placed` | info | Seri's next-day call taken by Twilio: `callBackOf` - the call it returns - `callId`, `callSid` (F26) | `worker/place-auto-call.ts` |
| `auto_call.call_back_refused` | warn | Seri's next-day call not placed: `callBackOf`, `reason` (`startCallBack`, F26) | `worker/place-auto-call.ts` |
| `auto_call.refused` | warn | Not placed: `reason`, with `leadId` or `listCustomerId`. A list call's reasons are `startListCall`'s (`AUTO-CALLS.md`, "How a call is placed") | `worker/place-auto-call.ts` |
| `auto_call.failed` | error | Twilio refused the lead's number - their call, used: `twilioStatus`, `twilioCode` | `worker/place-auto-call.ts` |
| `auto_call.not_placed` | error | Twilio refused for any other reason - our account, a limit - and the lead's call was not used (`AUTO-CALLS.md`, "When Twilio refuses"): `twilioStatus`, `twilioCode` | `worker/place-auto-call.ts` |
| `auto_call.unconfirmed` | warn | Twilio did not answer - the call may have gone out: `error` | `worker/place-auto-call.ts` |
| `auto_call.link_failed` | error | The call went out but could not be linked to its row | `worker/place-auto-call.ts` |
| `auto_call.dial` | info | One look of the worker placing calls, logged only when something happened - calls closed that never reached Twilio (`closed`), leads due (`due`), another worker dialling (`locked`), or the lists' work (C11): `inside` (the calling hours), `room` (Seri's leads' - none when she cannot call), `stopped` (`on_hold`, `silent`, `refused`, `calls_off`, `no_caller`, or null), `seriAsked` and `held` - the buckets held back for Seri, each its `bucketId` and `why`, `openai_down` or `ai_fallbacks` (B41) - `aiError` (OpenAI's status and code when it was down), `silent`, `skipped` (no longer due when their turn came), and how each call went - `placed`, `refused`, `failed`, `notPlaced`, `unconfirmed`; a `notPlaced` or `unconfirmed` ends the look. The lists (C11): `listSettled`, `listStopped`, `listsDone` - the look's tidying - `listRoom`, `listDue`, `listPlaced`, `listStuck` | `worker/index.ts` |
| `auto_call.dial_failed` | error | A look failed; the next tick tries again | `worker/index.ts` |
| `auto_call.webhooks_silent` | error | Twilio's reports are not reaching us, so nothing is placed: `calls`, how many unheard of. Once when it starts | `worker/index.ts` |
| `auto_call.twilio_refusing` | error | Twilio refused a call for our account's reasons, or never confirmed one, in the last 15 minutes, so nothing is placed until then. Once when it starts | `worker/index.ts` |
| `auto_call.calls_off` | info | The robot stopped placing calls: every bucket's calls are switched off (B34) - someone's decision, not a fault. Once when it starts; `auto_call.dialling_again` when one is switched on | `worker/index.ts` |
| `auto_call.no_caller` | error | The robot stopped placing calls: nobody to answer in any bucket whose calls are on - no knowledge pack for each, or her key not set (B53, B54, B58). Once when it starts. `auto_call.no_script` until B53 | `worker/index.ts` |
| `auto_call.no_lines` | error | A webhook found no lines for its call - only a row that is not the robot's call has none (B50, B53); the call ends quietly | `api/twilio-webhooks.ts` |
| `auto_call.dialling_again` | info | Placing calls again: `after`, what had stopped it. With a `bucketId`, that bucket of Seri's held back no more - `after` `openai_down` or `ai_fallbacks` (B41); the others' calls had gone on | `worker/index.ts` |
| `auto_call.answered` | info | The call was answered: `callSid`, and `to: 'seri'` - connected to Seri - or `to: 'list'`, a list customer's call given its message and ask (C15) | `api/twilio-webhooks.ts` |
| `auto_call.seri_unavailable` | warn | The call was answered but Seri cannot take it - on her own call, its bucket's calls switched off since it was placed (never on her next-day call, F48), her key gone, the bucket's pack unknown: `callSid`. The goodbye follows, with a call back due now (`auto_call.callback_booked`, `because: 'seri_unavailable'`; `AI-AGENT.md` section 2) | `api/twilio-webhooks.ts` |
| `auto_call.unknown_call` | warn | A webhook naming no row of ours, or another call's - or, accepting a transfer, no browser of ours: `path`, `callId` | `api/twilio-webhooks.ts` |
| `auto_call.answer_failed` | error | `/auto/answer` failed; the call ends quietly | `api/twilio-webhooks.ts` |
| `auto_call.transfer` | info | People rung for a "yes": `rung`, how many, and `holderFirst` - the lead's own agent, alone | `api/twilio-webhooks.ts` |
| `auto_call.holder_not_taken` | info | That agent let it ring out or declined (`agentId`, `dialStatus`); the others are rung next | `api/twilio-webhooks.ts` |
| `auto_call.transfer_missed` | info | Nobody took it: `reason` - `nobody_free`, `not_taken` or `hung_up` (the lead hung up while it rang), the last two with `dialStatus` | `api/twilio-webhooks.ts` |
| `auto_call.ring_not_taken` | warn | A transfer ring Twilio said `completed` that nobody took - its only accept refused; it ends as one nobody took. `dialStatus` | `api/twilio-webhooks.ts` |
| `auto_call.transferred` | info | Who took it: `callId`, `agentId`, `leadId`, `tookOverFrom`, and `listCustomerId` for a list customer's (C15) | `api/twilio-webhooks.ts` |
| `auto_call.transfer_refused` | warn | A person's accept refused: `reason` - `taken`, `inactive`, `not_found` | `api/twilio-webhooks.ts` |
| `auto_call.claim_failed`, `auto_call.after_failed` | error | The database failed as a person accepted (they are connected anyway), or as the ringing ended | `api/twilio-webhooks.ts` |
| `auto_call.ring_missed` | info | A person let it ring out: `agentId`, and `switchedOff` - false when the switch was already off, or they were on a call by then | `api/twilio-webhooks.ts` |
| `auto_call.rings_unread` | warn | Twilio could not be asked how each ring ended, so nobody was switched off | `api/twilio-webhooks.ts` |
| `auto_call.switch_off_failed` | error | Switching someone off failed | `api/twilio-webhooks.ts` |
| `auto_call.hold` | info | A "yes" put on hold | `api/twilio-webhooks.ts` |
| `auto_call.hold_ended` | info | The lead leaves hold for the busy line: `reason` (`nobody_coming`, `waited_too_long`, `not_on_hold`), `waitedSeconds`, `via` - `watcher` when the hold watcher cut the music, `music` when a track ended | `api/twilio-webhooks.ts` |
| `auto_call.hold_failed` | error | `/auto/hold` failed | `api/twilio-webhooks.ts` |
| `auto_call.hold_recheck` | info | The hold watcher sending a lead back: `reason` (`nobody_coming`, `waited_too_long`), `sent` - whether Twilio took it | `api/hold-watch.ts` |
| `auto_call.hold_closed` | warn | The watcher ended a held call whose end report never came, from Twilio's record | `api/hold-watch.ts` |
| `auto_call.hold_watch_failed` | error | A look of the hold watcher failed | `api/hold-watch.ts` |
| `auto_call.offer` | info | A lead on hold offered to someone who came free: `offerId`, `agentId`, `sent` - false when Twilio would not take the redirect | `api/hold-watch.ts` |
| `auto_call.offer_ringing` | info | The call reached `/auto/offer` and rings that person | `api/twilio-webhooks.ts` |
| `auto_call.offer_not_taken` | info | `outcome` (`declined`, `missed`, `failed`, `hung_up`) and Twilio's `dialStatus` | `api/twilio-webhooks.ts` |
| `auto_call.offer_failed` | error | From `/auto/offer` with `callId`; or, with `userId`, offering to someone who had just come free failed - their browser's answer is not affected | `api/twilio-webhooks.ts`, `api/calls.ts` |
| `auto_call.verdict` | info | Twilio's verdict on a live call acted on: `verdict` (`beep`, `machine`, `fax`), `action` (`voicemail`, `hang_up`, `carry_on`), `tookOver` - false on `carry_on`, or when Twilio refused the takeover | `api/twilio-webhooks.ts` |
| `auto_call.verdict_failed` | error | After Twilio had its answer | `api/twilio-webhooks.ts` |
| `auto_call.after_takeover` | info | A request about a call the voicemail message had taken over, ignored - nothing carried out, not taken for a transfer: `path`, `dialStatus` for a ring's end. From `/auto/after`, `/auto/ai-after`, and the goodbye when Seri cannot take a call | `api/twilio-webhooks.ts` |
| `auto_call.ai_after` | info | The end of Seri's part (`AI-AGENT.md`): Twilio's `status` (`ended`, `failed`, `completed`), the `action` carried out (null: she ended with none), `hungUp`, Twilio's `errorCode` on a failure, `why` for a fallback; then the transfer's own lines | `api/twilio-webhooks.ts` |
| `auto_call.ai_after_failed` | error | The call ends quietly | `api/twilio-webhooks.ts` |
| `auto_call.callback_booked` | info | A call back Seri booked was saved, once: `callbackId`. With `because`, one booked for her, due now, with the goodbye: `seri_failed` - she failed during the call (B51) - or `seri_unavailable` - she could not take it when it was answered (B54) | `api/twilio-webhooks.ts` |
| `auto_call.callback_time_refused` | error | Its time fell outside the agents' hours on the second check - `why`: `past`, `too_soon`, `too_far`, `outside_hours`. A bug, since the relay checked it first; booked all the same | `api/twilio-webhooks.ts` |

### Seri

Seri's relay is the WebSocket Twilio opens when a call goes to her; her brain
understands, decides and speaks (`AI-AGENT.md`). Never a word said: those are in
`call_ai_turns`. After `ai_relay.started`, lines carry `callId` only.

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `ai_agent.no_key` | warn | Once per process: Seri asked for - a bucket's calls switch on, a bucket with a pack for her next-day calls (F48), a call to us nobody takes (F47) - but `OPENAI_API_KEY` is not set, so she takes no call. Never the key | `ai/settings.ts` |
| `bucket.switched` | info | A bucket's texts or calls switch changed from Admin > Configuration (B32): `bucketId`, `which` (`texts` or `calls`), `to` (true or false), `changed`, `via: 'website'`, `userId`. `npm run bucket` prints instead; both are in the activity log | `api/admin/config.ts` |
| `ai_agent.openai_down` | error | A bucket whose calls go to Seri held back: OpenAI did not answer the one-word check - `bucketId` (B41: one line for each of her buckets, OpenAI being the same for all), `err`, its status and code only (`OpenAI 401 invalid_api_key`, `OpenAI timed out`). Every bucket called is hers since B54, so nothing is placed meanwhile. Once when it starts | `worker/index.ts` |
| `ai_agent.fallbacks_paused` | error | A bucket held back: its last three calls of hers all fell back - `bucketId` (B41), `minutes`, the pause (15). The other buckets' calls go on. Once when it starts. She is asked about only when there is room to place calls, so a look with nobody free leaves either hold standing - no `auto_call.dialling_again` until she has been asked again (`holdChanges`, `worker/auto-calls.ts`) | `worker/index.ts` |
| `ai_relay.started` | info | She took the call: `callId`, `leadId`, `callSid`, and `pack` - the knowledge pack she took it with, its bucket's (B40) | `ai/relay.ts` |
| `ai_relay.refused` | warn | A connection refused, `reason`: `not_found` (another path, with the `path`), `bad_signature` (usually a wrong `PUBLIC_URL`), `no_setup` (something else came first - `first`, its type - or nothing within 10 seconds), `bad_setup` (no call named), or why the call could not be hers - `already_started`, `over`, `other_call`, `not_automated`, `no_such_call`; `reconnect: true` for a reconnect refused | `ai/relay.ts` |
| `ai_relay.closed` | info | The session ended: the WebSocket `code`, how many `turns` were kept, and `ended` - whether her part had ended before it closed; false is a hang-up or Twilio's side ending it | `ai/relay.ts` |
| `ai_relay.second_setup`, `ai_relay.bad_message` | warn | Ignored; the call goes on | `ai/relay.ts` |
| `ai_relay.twilio_error` | warn | Twilio reported an error; what it said is kept as a turn, since it can quote her words | `ai/relay.ts` |
| `ai_relay.turn_not_saved` | error | A turn the database refused: `who`. The call goes on | `ai/relay.ts` |
| `ai_relay.failed` | error | The relay itself failed: once she is on the call, her part ends with the fallback (`relay_failed`); before that, the socket is closed (code 1011) | `ai/relay.ts` |
| `ai_relay.socket_error` | warn | Her part ends with the fallback (`socket_error`) | `ai/relay.ts` |
| `ai_relay.no_lines` | error | No lines for the call at `setup` - only a row that is not the robot's call; the session closed before she started. `ai_relay.no_script` until B53, when she needed a script | `ai/relay.ts` |
| `ai_relay.no_pack` | error | No knowledge pack for the call: `pack` - the key its bucket names, null for none, or, picked back up, the one it started with - not in this build. The session closed (1011) before she took the call - or, picked back up, before she went on. A fault: a bucket with no pack is never sent to her - `seriGreeting` gives the goodbye, `auto_call.seri_unavailable` - and the api refuses to start on a bucket naming a pack it lacks (B40) | `ai/relay.ts` |
| `ai_relay.detail_not_saved` | error | A detail she heard could not be written: `field` - never its value. The call goes on (F13) | `ai/relay.ts` |
| `ai_relay.end_not_saved` | error | Her action could not be recorded on the call: `action`. The call ends as she chose all the same | `ai/relay.ts` |
| `ai_relay.who_failed` | error | Who is there could not be read; taken as nobody | `ai/relay.ts`, `ai/conversation.ts` |
| `ai_relay.resumed` | info | Twilio reconnected and the call was picked back up: `leadId`, `attempt` (Twilio's count, or null), `turns` (kept so far), and `answering` - the lead had said something she then answered at once - or `ended`, the action she had already chosen, carried out | `ai/relay.ts` |
| `ai_relay.replaced` | warn | A reconnect while this api still held the call's old line, which was cut | `ai/relay.ts` |
| `ai_relay.reply` | info | One per reply: `who` (who was there), `latencyMs` (the lead's words reaching us to her first sentence going out), `firstWordMs` (to OpenAI's first word - the rest is the first sentence being written whole), `sentences`, `replaced` (the sentence check replaced one), `action` (or null), `stopped` (`talked_over`, `lead_said_more`, `call_closed` - the sentences already sent are kept as her turn and nothing more is sent - or null), `filler` ("One moment..." was said), `unsaid` (sentences written after a question and never said, her action waiting for the answer) | `ai/conversation.ts` |
| `ai_relay.ended` | info | The session ended with her action, or the relay's own ending: `action`, and `reason` - for `end_call`, hers (`not_interested`, `wrong_person`, `emergency`, `other`) or the relay's (`no_response`, `time_limit`); for `fallback`, why (`model_failed`, `model_slow`, `socket_error`, `relay_failed`) | `ai/conversation.ts` |
| `ai_relay.model_failed` | error | OpenAI failed; her part ends with the fallback - not when the call closed while she was thinking (a voicemail's beep took it, the lead hung up). `err` is only OpenAI's status and code, never its message, which can quote part of the key | `ai/conversation.ts` |
| `ai_relay.empty_reply` | warn | A reply with neither words nor an action when her brain had something to say. A silence the brain chose - a voicemail's greeting, an "okay" with no question open - is not one | `ai/conversation.ts` |
| `ai_relay.filler` | warn | No first word from OpenAI in 4 seconds: "One moment..." said, `waitedMs` | `ai/conversation.ts` |
| `ai_relay.model_slow` | error | Still none 4 seconds later: the fallback, `waitedMs` | `ai/conversation.ts` |
| `ai_relay.still_there` | info | The lead silent 6 seconds: "are you still there?" said, with `heldMs`, how long noises with no words held that silence | `ai/conversation.ts` |
| `ai_relay.wrap_up` | info | Three minutes in: the note to wrap up went with her reply | `ai/conversation.ts` |
| `ai_relay.verdict_wait` | info | An action that ends the call waited for Twilio's verdict on who answered: `action`, `waitedMs`, `verdict` - `in`, `taken` (the voicemail message took the call, nothing ended) or `none` after 15 seconds. Not logged when the verdict was already in | `ai/conversation.ts` |
| `ai_relay.heard_anyway` | info | Twilio said nothing was heard when the lead talked over her, but her first sentence had gone out `sinceMs` before (2 seconds or more), so that sentence is taken as heard rather than all of her reply as unsaid - also when her reply had all gone out before Twilio said so | `ai/conversation.ts` |
| `ai_brain.turn` | info | One per reply: `understood` (`fast` - a bare yes or no read without OpenAI; `openai` - the understand step; `early` - started while the lead was still speaking, and used; `refused` - after an action the call's check refused), `understandMs` (the wait on understanding once the lead had finished - 0 when not asked, often near 0 when `early`), `partials` (the lead's words still being said that came this turn), `lastPartialMs` (how long before the final words the last of them came, or null), `headStartMs` (how long understanding had run when the final words came - null unless `early`), `acts` (how many), `moves` (the policy's moves, by kind: `answer,offer`), `action` (or null) | `ai/brain.ts` |
| `ai_brain.after_question` | info | Speak wrote words after her question in a reply that is not an ending, and they were not said (F42): `callId`. Her brief asks for one question, last; now and then is the model - every reply, look at her brief | `ai/brain.ts` |
| `ai_brain.number_unread` | warn | Whose a hidden caller's number is could not be read as she read it back (F34): `callId`, `err`. She goes on as for a number nobody holds - their name and email asked | `ai/brain.ts` |
| `ai_brain.unreadable` | warn | The understand step's answer could not be read: taken as a line not made out, and she asks them to say it again | `ai/brain.ts` |
| `ai_policy.guard` | warn | The call's own check (`toHandoff`) refused an action the policy chose - a policy fault: the safe move is said instead, never the action | `ai/brain.ts` |

### Call lists

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `list_call.stuck` | warn | List calls open past the left-open sweep's wait, each holding its customer until the sweep closes it from Twilio's record: `count`. Logged when the number changes, read only when the lists' pick runs (C11) | `worker/index.ts` |
| `list_call.key` | info | A list customer's key, or none: `callId`, `key` (a digit, or null), `asking` (1, 2, or `wait`), and on a wait `waits`, the waits done (C16) | `api/twilio-webhooks.ts` |
| `list_call.wait` | info | The goodbye waiting for Twilio's verdict (C16, `AUTO-CALLS.md`, "Voicemail"): `callId`, `wait` (its number), `verdict` (`none` or `machine`) | `api/twilio-webhooks.ts` |
| `list_call.key_ignored` | info | A 1 or a 2 not acted on: the voicemail had the call (`takenByVerdict`), or a key was kept already - Twilio asking again | `api/twilio-webhooks.ts` |
| `list_call.key_failed` | error | The key route failed - the call hung up quietly: `callId`, `err` | `api/twilio-webhooks.ts` |
| `list_text.sent` | info | A 2's form text sent: `callId`, `listCustomerId`, `textId`, `eztMessageId` - never its words, which hold the link (C17) | `db/list-texts.ts` |
| `list_text.unconfirmed` | warn | No answer from EZ Texting in time: the text may have gone, left `sending` and counted as sent - `callId`, `listCustomerId`, `textId`, `err` | `db/list-texts.ts` |
| `list_text.blocked` | info | The number on the DNC list: nothing sent, the customer stopped `stopped_dnc` - `callId`, `listCustomerId`, `textId` | `db/list-texts.ts` |
| `list_text.failed` | warn | EZ Texting refused the text: the customer due again - `callId`, `listCustomerId`, `textId`, `err`. At error with `sent: false`: its row could not be written, so nothing was sent | `db/list-texts.ts` |
| `list_text.not_sent` | info | No text asked for: `reason` - `already`, one stands for the customer (a second 2); `no_link`, the call holds no 2 or the customer no code or phone; `no_list` - with `callId`, `listCustomerId` | `db/list-texts.ts` |
| `list_text.record_failed` | error | EZ Texting's answer could not be kept: the row stays `sending`, never sent again - `listCustomerId`, `textId`, `err` | `db/list-texts.ts` |
| `list_form.saved` | info | A list customer's form submitted (C18): `listCustomerId`, `detailsId` - never an answer, nor the link's code | `api/list-form.ts` |
| `list_customer.status_set` | info | A rep set a list customer's status (C24): `listCustomerId`, `status`, `blocked`, `userId` | `api/list-customers.ts` |
| `list_customer.email_checked` | info | A rep confirmed a list customer's email: `listCustomerId`, `userId` - never the email | `api/list-customers.ts` |
| `list_customer.details_saved` | info | A rep saved a version of a list customer's details: `listCustomerId`, `detailsId`, `fields` - the names of those changed, never a value - `userId` | `api/list-customers.ts` |
| `list_form.refused` | info | A submission refused: `reason` - `invalid`, with `fields`, the names of those at fault; `unknown`, a code no one holds; `expired`; `too_many` - and `listCustomerId` when the code is someone's | `api/list-form.ts` |
| `call_list.uploaded` | info | A file stored as a list, a draft (`CALL-LISTS.md`, "A list's life"): `listId`, `rows`, `toCall`, `userId` - never a value from the file | `api/call-lists.ts` |
| `call_list.moved` | info | A person moved a list: `listId`, `action` (`start`, `pause`, `resume`, `cancel`), `from`, `to`, `setAside`, `userId` | `api/call-lists.ts` |
| `call_list.downloaded` | info | A list's results file downloaded (C25): `listId`, `rows`, `userId` - never a value from it | `api/call-lists.ts` |
| `call_list.lines_changed` | info | A list's lines saved (`CALL-LISTS.md`, "The lines"): `listId`, `lines` - the names of those that changed, never their words - and `userId`. The caller's name is not changed here: every list's is Seri's (`LIST_CALLER_NAME`) | `api/call-lists.ts` |

### Transcripts and errors

| Event | Level | When, and its fields | File |
|---|---|---|---|
| `transcript.tick` | info | Only when something moved: `requested`, `completed`, `failed`, `waiting` (`TWILIO.md`, "Recordings and transcripts") | `worker/index.ts` |
| `transcript.tick_failed` | error | The pass failed | `worker/index.ts` |
| `transcript.request_failed` | warn | Twilio would not take a transcript request: `transcriptId`, `callId`, `gaveUp` | `worker/transcripts.ts` |
| `transcript.read_failed` | warn | A finished transcript could not be read | `worker/transcripts.ts` |
| `http.unhandled` | error | An error no route handled: `method`, `path` (the EZ Texting webhook as `/api/webhooks/eztexting/:token`, a list customer's form as `/api/form/:code`), `err` | `api/http.ts` |

### Not logged, or not as JSON

| What | Why |
|---|---|
| `POST /api/calls/ringable` | Each open browser says whether it can take a call every 30 seconds - two lines a minute per agent, saying nothing new. Its state is `users.ringable_until`; a failure still reaches `http.unhandled` |
| `src/cli/create-superadmin.ts`, `src/cli/twilio-configure.ts`, `src/cli/send-waiting-openers.ts`, `src/cli/bucket.ts` | They print with `console` to a person's terminal. The superadmin command prints a one-time password, which must never become a shipped log line; a bucket's switches - its calls Seri's - are activity-log rows, `bucket.switched` (her own switch's command, src/cli/ai-agent.ts, removed by B58) |
| The resend after an outage | Prints its list for the person running it; run with `docker compose exec`, its output stays in that terminal. The sender it shares with the retry (`worker/opener.ts`, `db/outbound.ts`) writes only `sms.name_dropped`, `sms.unconfirmed` and `sms.record_failed`; `sms.sent` and `sms.failed` are the poller's and the retry's own. Each text is a `messages` row (`OPENERS.md`, "Resending after an outage") |
| `src/ai/evals/understand-run.ts`, `src/ai/evals/speak-run.ts` | Seri's test sets, run by hand (`AI-AGENT.md`) |
| `scripts/migrate.js`, `src/config.ts` | `config.ts` runs before anything else exists, to say which env var is missing |

## Health endpoint

`GET /api/health` answers `{"status":"ok"}` and touches neither the database nor
the worker: it proves the api process is alive, for a Caddy or container check
(none is configured). A test asserts it never reaches the database, since that is
the whole difference between the two.

`GET /api/admin/health` is the deep check, superadmin only, for Admin > Overview's
System card (`db/health.ts`, `api/admin/health.ts`). Seven checks - six from
`db/health.ts`, and `calling`, added by the route - each with its own `status`, a
`message` when degraded, and a `detail` object. The top-level `status` is
`degraded` if any check is; `info` never makes it so. It answers 200 even when
degraded: the report is the point, and a monitor reading only the status code would
see a hard failure for a slightly late poll.

| Check | Degrades when |
|---|---|
| `database` | `SELECT 1` fails. Nothing below runs: the response returns early rather than letting more queries fail in turn |
| `poller` | EZ Texting was last read over 6 minutes ago, or never has been |
| `webhook` | Never - its status is `info`: a quiet night is not a broken webhook. It reports the last inbound reply we stored, for a person to read - not every webhook: a request we ignored, and Twilio's, do not move it |
| `expiry` | An open conversation is more than 10 minutes past its `expires_at`. The worker sweeps every cycle, every 30 seconds by default, so that is many missed sweeps, not one slow one. It also reports how many are due but not yet swept |
| `groups` | A bucket has no main EZ Texting group set, or one of its groups is gone from the account (`*_missing_since`, set by the worker's look - B21). Read from the bucket rows, never from EZ Texting: the api spends none of the account's requests on it. An in-app group not made yet is no fault - the poller makes it before a bucket's first move (`ensureInAppGroup`). The message names each bucket and group; `detail.buckets`, every bucket's two groups |
| `sending` | `EZT_SEND_GROUP` is unset, so `sendMessage` refuses every send - or the newest send attempt of the last day was refused by EZ Texting. It reports the day's failures and the last successful send; a refused send is kept, marked failed (`db/failed-sends.ts`) |
| `calling` | The phone number or the TwiML App does not point at this server, the number is not on the account, or Twilio could not be asked. With calling not set up it is `info` |

**The poller's liveness is when it last read EZ Texting**, never a contact's
`createdAt`, which stands still on a quiet account while the worker polls every 30
seconds. The poller writes `ezt_last_read_at` on every poll that read a bucket's
group, failed contacts or not, and on one with no bucket to read
(`db/poll-state.ts`, `LAST_READ_AT_SQL`); with no row, the poller has never run.
The date-based poller's checkpoint, and the fallback to its time, went in B55.
`scripts/health-live-check.ts` pins it: a fresh poll on a quiet account is healthy,
a 15-minute-old one is not, five minutes is still healthy and seven is not, and an
old checkpoint row left behind is neither read nor shown. So a contact the database refuses never makes the `poller` check degraded - the
poll read the account all the same. Its only sign is `poll.contact_failed`, and
`failed` above 0 on `poll.tick` (`DEPLOY.md`, "When it goes wrong"). The
worker has no HTTP server, so what it writes is the honest signal that it is alive.
6 minutes is twelve 30-second cycles: a slow EZ Texting page or a restart is not a
false alarm, and a dead worker is noticed within the working hour.

**Calling is checked against Twilio, not the database**
(`integrations/twilio-health.ts`). Twilio asks two addresses how to handle a call -
the TwiML App's Voice URL for a call a browser places, the phone number's for a lead
calling in - and if either points somewhere else, calls simply stop arriving: nothing
crashes and nothing is logged, because the request never reaches us. `twilio:configure`
refuses to move production's number from a laptop (`TWILIO-SETUP.md`, "What it needs on the
Twilio account"), which leaves a change made by hand in the Twilio Console as the
usual cause. So the check asks Twilio where both point and compares them with
`PUBLIC_URL`; its message says which is wrong, and to run `npm run twilio:configure`
on this server. Twilio is asked at most once a minute - the Overview page polls every
five seconds - so a fix shows within a minute. It reports where the two point, never
a credential, and places no call: it proves the wiring, not that a phone rings.

**Anything watching from outside needs a session,** so an uptime service cannot poll
the deep check. If one is wanted, it gets a separate unauthenticated route returning
less - not this guard removed.

## Decisions

| Decision | By | Date |
|---|---|---|
| Structured JSON lines, and never a phone number, message body, name, password, token or the EZ Texting credentials - enforced in the logger, not left to call sites | Jeel | 2026-09-23 |
| The deep health check is superadmin-only: it says how the business is doing, not just whether a process is up. External monitoring would get its own unauthenticated route returning less | Jeel | 2026-09-23 |
| Every health check judges what really happens - real sends, a real sweep - not a setting ("i want all real") | Jeel | 2026-09-28 |

## How to add an entry

1. Log with `log.info`, `log.warn` or `log.error` from `lib/log.ts`: a dotted event
   name, ids in their own fields, never a number, a body, a name or a secret - and
   never what was said or heard. `error` only for what someone should be woken for.
2. In the same commit, its row in "Events in use", in its area's table - event,
   level, when and its fields, file - and a History line. A new event that is not
   here is one nobody querying the logs will know to look for.

## History

- 2026-12-29 · `call.seri_unavailable`, `auto_call.seri_unavailable` and `ai_agent.no_key` read against F47 and F48 · docs read against the code
- 2026-12-28 · `ai_brain.after_question` · F42
- 2026-12-27 · `call.finished`'s `outcome` is what was saved, Twilio's beside it as `reported` · F35
- 2026-12-27 · `ai_brain.number_unread` · F34
- 2026-12-27 · `permission.caught_up`, `permission.catch_up_failed` · F30
- 2026-12-27 · `auto_call.call_back_placed`, `auto_call.call_back_refused`; `auto_call.answered` with `mode: 'call_back'`; the look's `callBacksDue` and `callBacksPlaced` · F26
- 2026-12-27 · `call.incoming` with `to: 'seri'` for a hidden number too · F24
- 2026-12-27 · `auto_call.seri_back`, `auto_call.seri_back_failed` · F23
- 2026-12-27 · `auto_call.list_to_seri`, `auto_call.list_to_seri_failed`; `auto_call.seri_unavailable` on a list call too · F22
- 2026-12-27 · `call.seri_transfer`, `call.seri_transferred`, `call.seri_back`, `call.seri_back_failed` · F21
- 2026-12-27 · `call.to_seri`, `call.seri_hand_over_failed` · F20
- 2026-12-27 · `call.incoming` with `to: 'seri'`; `call.seri_unavailable`, `call.seri_answer_failed` · F19
- 2026-12-27 · `call.seri_after`, `call.seri_callback_booked`, `call.unknown_seri_call`, `call.seri_after_failed` · F18
- 2026-12-26 · `ai_relay.detail_not_saved` · F13
- 2026-12-26 · `call.ring_missed`, `call.rings_unread`, `call.switch_off_failed` · F06
- 2026-12-26 · `call.missed_text_failed` · F05
- 2026-12-26 · `sms.no_permission`; `sms.failed`'s `blocked` covers a number with no permission to be texted · F02
- 2026-12-24 · `call.closed_late` for a call to us after 2 minutes; `twilio.request_failed`'s `incoming_rings` · E12
- 2026-12-24 · `call.started`, `call.refused` and `call.failed_to_start` name a list customer a rep calls, `listCustomerId` · E11
- 2026-12-22 · `call.incoming` and `call.taken` name a call-list customer calling back, `listCustomerId` · E09
- 2026-12-22 · `call.incoming`'s `payPerCall` and `call.pay_per_call_unknown_bucket` gone with the pay-per-call numbers: one number (`PAY-PER-CALL.md`) · Jeel · E08
- 2026-12-22 · `call.incoming`'s `payPerCall`; `call.pay_per_call_unknown_bucket` · E01
- 2026-12-17 · `call_list.lines_changed` has no caller's name; `list_call.key_ignored` for a 2 too; `auto_call.transferred`'s `listCustomerId`; `ai_relay.no_pack` without the script; `poll.move_failed` and the `groups` check without the switch-over · audit
- 2026-12-16 · `call_list.downloaded` · C25
- 2026-12-16 · `list_customer.status_set`, `list_customer.email_checked`, `list_customer.details_saved` · C24
- 2026-12-15 · `list_form.saved`, `list_form.refused`; the form's path as `/api/form/:code` · C18
- 2026-12-15 · `list_text.*`; `formCode` and `formLink` redacted · C17
- 2026-12-15 · `list_call.wait`; `list_call.key`'s `asking: 'wait'` and `waits` · C16
- 2026-12-15 · `list_call.key`, `key_ignored`, `key_failed`; `auto_call.answered`'s `to: 'list'` · C15
- 2026-12-15 · `auto_call.placed`, `refused`, `failed`, `not_placed`, `unconfirmed` and `link_failed` carry `listCustomerId` for a list customer's call · C12
- 2026-12-15 · `auto_call.dial` counts the lists' work; `list_call.stuck` · C11
- 2026-12-15 · `call_list.moved` · C08
- 2026-12-15 · `call_list.uploaded`; `customerId` redacted · C07
- 2026-12-15 · "Call lists": `call_list.lines_changed` · C09
- 2026-12-12 · `bucket.group_not_filled`, the look's `bucket.group_set`, `bucket.switched_over` and `poll.tick`'s `switchingOver` and `fromBefore` gone with the switch-over and `EZT_GROUP`; the `poller` check reads `ezt_last_read_at` alone, no `checkpointValue` · B55
- 2026-12-06 · Gone with Seri's own switch: `ai_agent.switched` (info: her switch for a bucket changed from Admin > Configuration - `bucketId`, `to`, `changed`, `via: 'website'`, `userId`); her calls are the bucket's calls switch, `bucket.switched` with `which: 'calls'`. `auto_call.seri_unavailable` and `ai_agent.no_key` read that switch · B58
- 2026-12-05 · `poll.tick`'s `lagging`: people listed in a main group but moved out of it, left alone - the list lags behind a move · B56
- 2026-12-03 · `poll.tick`: no line for a bucket with its texts off · B26
- 2026-12-04 · `bucket.switched`, a bucket's texts or calls switch changed from Admin > Configuration · B32
- 2026-12-03 · `bucket.switched_over`; `poll.tick` with `switchingOver` and `fromBefore` in a switch-over's read; `poll.move_failed` names `createdAt`, not a lead, for someone from before · B25
- 2026-12-03 · `poll.tick` one line per bucket, with `bucketId`, `moved`, `settled`, `whole`; `poll.move_failed`, `poll.bucket_failed`, `poll.rate_limited`; `poll.contact_failed` with `bucketId`; `poll.failed` no longer for a second bucket or a page oldest first · B24
- 2026-12-03 · `bucket.group_set`, `bucket.group_not_filled`, `bucket.group_renamed`, `bucket.group_missing`, `bucket.group_found`, `bucket.groups_check_failed`; the `groups` health check · B21
- 2026-12-02 · Gone with the robot's script: `auto_call.answer` (info, one per answer: `step`, `attempt`, `meaning`, `confidence`, `hungUp`, `result`, `kept`, never what was heard), `auto_call.gather_failed`, `auto_call.broken_script`, and `auto_call.no_script` ("a call that needs its bucket's script has none"); `auto_call.answered`'s `to` only `seri`. New: `auto_call.seri_unavailable`, and `auto_call.callback_booked`'s `because: 'seri_unavailable'`; `auto_call.no_caller` means Seri off, not "no script"; `ai_agent.no_key` means nobody is called, not the script · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · `auto_call.callback_booked` with `because: 'seri_failed'`; `auto_call.no_script` no longer for Seri failing in a bucket with no script · B51
- 2026-12-02 · `ai_agent.openai_down` and `fallbacks_paused` name the bucket held back, `bucketId`, and no longer mean every call stopped; `auto_call.dialling_again` with a `bucketId` when its hold ends; `auto_call.dial`'s `stopped` loses `openai_down` and `ai_fallbacks` for `held` · B41
- 2026-12-02 · `ai_agent.switched` carries `bucketId`: Seri's switch is per bucket · B35
- 2026-12-01 · `ai_relay.no_pack`; `pack` on `ai_relay.started`; `api.started`'s `knowledge` each pack and its version · B40
- 2026-11-30 · `api.refused_start` with `ai_pack_unknown`, and `pack` on `ai_knowledge_invalid`; `api.packs_unchecked` · B36
- 2026-11-30 · `auto_call.no_caller` in place of the worker's `auto_call.no_script`; `auto_call.no_lines`; `ai_relay.no_lines` in place of `ai_relay.no_script` · B53
- 2026-11-30 · `auto_call.no_script` and `ai_relay.no_script` also when the call's lines cannot be found · B50
- 2026-11-30 · `auto_call.calls_off`; `auto_call.no_script` only for the buckets whose calls are on; `auto_call.refused` may say `bucket_off` · B34
- 2026-11-30 · `call.missed_line_failed` · B33
- 2026-11-28 · `poll.failed` also when there is more than one bucket, before anything is read · B08
- 2026-11-28 · `poll.failed` names every way a poll fails, the database's included, and what each leaves of the checkpoint; the health endpoint says a refused contact never makes the `poller` check degraded, so its log line is the only sign · review of B01-B06
- 2026-12-01 · `returned` and `noted` on `poll.tick` · B23
- 2026-11-28 · `poll.contact_failed`, and `failed` on `poll.tick`; the `poller` check reads when EZ Texting was last read (`ezt_last_read_at`), the checkpoint's `updated_at` its fallback · B06
- 2026-11-27 · Rewritten as a reference: one row per event from a grep of `log.info|warn|error` in `backend/src` - 135 events; rows of their own for `call.ring_not_taken`, `call.closed_late`, `call.close_late_failed`, `call.left_open_watch_failed`, `auto_call.ring_not_taken`, `twilio.request_failed` and `auto_calls.test_numbers_invalid`, which were sentences inside other rows; "The two ways this system goes quiet" and the CloudWatch note handed to `DEPLOY.md` · D11
- 2026-11-24 · `ai_agent.switched`, Seri's switch changed from Admin > Configuration
- 2026-11-23 · `ai_relay.empty_reply` no longer warns on a silence her brain chose · review R9
- 2026-11-22 · From the review: an E.164 number inside any text is redacted - a send refused for a blocked number carried the number in its error's message, which every `sms.failed` line logged (H1); `http.unhandled` logs the EZ Texting route as `:token` - the last error handler logged the webhook's address, secret token and all, when the database failed before the handler's own `try` (H2); `call.unknown_take` logs `toBrowser`, never Twilio's `To` (H3); `call.closed_late` and its failures (H4); `call.ring_not_taken` and `auto_call.ring_not_taken` (H9); `ai_relay.reply`'s `stopped: 'call_closed'` (M6); `ai_relay.heard_anyway` also when her reply had all gone out - before, all of it counted as heard (M1; A34's calls 136, 137); `webhook.ignored` with `bad_fields` (M13); `worker.another_running` and `worker.cycle_failed` (M14); `sms.unconfirmed` the only line for a timed-out send, and `opener.retry`'s `unconfirmed` (M15); `twilio.request_failed` - Twilio's errors had been swallowed, a call already over and a refused key alike (M23); `auto_calls.test_numbers_invalid` (M25)
- 2026-11-19 · `ai_relay.written_action` removed with today's brain: it warned when the brain wrote her action in square brackets instead of taking it, and the relay took it (from A21); the new brain's action is decided in code. Its answer test set's runner, src/ai/evals/run.ts, removed too
- 2026-11-18 · `ai_brain.turn` gains `early`, `partials`, `lastPartialMs`, `headStartMs` · A33
- 2026-11-17 · `ai_brain.turn`, `ai_brain.unreadable`, `ai_policy.guard` · A30
- 2026-11-13 · `ai_relay.resumed`, `ai_relay.replaced`, `ai_relay.refused` with `reconnect`, `api.stopping` with `seriCalls` - the line dropping; and a stop for OpenAI or Seri's fallbacks no longer followed by `auto_call.dialling_again` until she has been asked again
- 2026-11-12 · The relay's events (A10-A12), `auto_call.answered`'s `to` (A13), `auto_call.ai_after` (A14), `auto_call.callback_booked` and `callback_time_refused` (A15), `ai_agent.openai_down` and `fallbacks_paused`, with `openai_down` and `ai_fallbacks` in `auto_call.dial`'s `stopped` (A17), `ai_relay.verdict_wait` (A18)
- 2026-11-11 · `ai_agent.no_key` (A01); `api.refused_start` with `ai_knowledge_invalid`, and `api.started` with `knowledge` (A03)
- 2026-10-29 · `auto_call.not_placed`, `auto_call.twilio_refusing` · T28
- 2026-10-24 · `auto_call.dial` and the robot's stops, `auto_call.dialling_again`, `auto_call.hold_closed` (T20); `auto_call.verdict`, `verdict_failed`, `after_takeover` - `auto_call.machine`, logged by the transfer when a machine answered, gone (T18); `call.incoming` with `ring: 'group'`, `call.taken`, `call.take_refused`, `call.unknown_take`, `call.take_failed`, `call.end_not_recorded` (T19)
- 2026-10-22 · `auto_call.offer`, `offer_ringing`, `offer_not_taken`, `offer_failed` · T17
- 2026-10-21 · `auto_call.hold`, `hold_ended`, `hold_recheck`, `hold_failed`, `hold_watch_failed` · T16
- 2026-10-20 · `auto_call.transfer`, `holder_not_taken`, `transfer_missed`, `transferred`, `transfer_refused`, `claim_failed`, `after_failed` (T15a, T15b); `ring_missed`, `rings_unread`, `switch_off_failed` (T15c)
- 2026-10-19 · `auto_call.answer` (T13); the link's texts logged with `key: call_link_text` (T14)
- 2026-10-18 · `auto_call.placed`, `refused`, `failed`, `unconfirmed`, `link_failed`, `answered`, `unknown_call`, `no_script`, `broken_script`, `answer_failed`, `gather_failed` (T12); `auto_calls.off` and `worker.started`'s `autoCalls` (T10, T20)
- 2026-10-16 · `twilio:configure` refuses to move production's number from a laptop, until then the usual cause of what the `calling` check catches
- 2026-10-05 · The first question keeps `key: question_1` though its words come from the flow; a reply's text logs `flow`
- 2026-10-02 · The `calling` health check
- 2026-10-01 · Browser calling's events, `call.*`, `twilio.*` and `calling.off` · Phase 4
- 2026-09-28 · Structured logging built (Phase 3 task 26). Six lines in `webhooks.ts` were logging raw phone numbers into logs that ship off the instance; after the change a real webhook was fired and the number appeared nowhere. `svc` worked out from the entry point: on the first run every worker line said `svc: "api"`. The first event list named three never built - `webhook.received`, `lead.created`, `auth.login_failed`; a failed sign-in is in the activity log (`AUDIT.md`)
- 2026-09-28 · The health checks made real (Jeel: "i want all real"): `webhook` and `expiry` had always said `ok`, and `sending` said `ok` while EZ Texting refused every text, as it checked only the setting. The poller had written its checkpoint only when a new contact arrived, so `updated_at` stood still on a quiet account and the `poller` check called a healthy worker degraded; it is now written on every successful poll. A paragraph here had said expiry never set the verdict
- 2026-09-26 · The deep health endpoint built (Phase 3 task 13)
