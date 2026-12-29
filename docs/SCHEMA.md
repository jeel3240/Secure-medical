# Database schema

Every table in the app's Postgres database, one section each: its columns, what
each means, its constraints and indexes, and the migration that made it. The
migrations in `backend/src/db/migrations/` - `001` to `056`, run in order by
`backend/scripts/migrate.js` - are the source of truth; this doc is checked
against them. What a table is *for*, and the rules the code keeps with it, are in
the doc named beside it.

Everything hangs off `leads.id`. No foreign key to `leads` cascades, so a lead
with history cannot be deleted (`AUDIT.md`, "A lead with history cannot be
deleted"). Times are `TIMESTAMPTZ`; "default now()" is the time the row was
written.

## Tables

| Table | Holds | Owner doc |
|---|---|---|
| `users` | Agents and superadmins | `AUTH.md` |
| `leads` | One person, pulled from EZ Texting - or made by their own call (`PAY-PER-CALL.md`) | `POLLER.md` |
| `conversations` | Where a lead is in its SMS flow | `STATE-MACHINE.md` |
| `messages` | Every text in or out | `WEBHOOKS.md`, `STATE-MACHINE.md` |
| `calls` | Every call: an agent's, a lead's, the robot's - to a lead or a list customer | `TWILIO.md`, `AUTO-CALLS.md`, `CALL-LISTS.md` |
| `dispositions` | An agent's outcome on a lead | `AGENT-WORKSPACE.md` |
| `notes` | An agent's notes on a lead | `AGENT-WORKSPACE.md` |
| `callbacks` | Scheduled call backs | `CALLBACKS.md` |
| `dnc_list` | Numbers that must never be contacted | `AGENT-WORKSPACE.md`, "Blocking a number"; `STATE-MACHINE.md`, "Opting back in" |
| `settings` | Key/value configuration | this doc, "`settings` rows" |
| `scoring_rules` | The first flow's points - not read | `FLOWS.md` |
| `tiers` | HOT / WARM / LOW score bands | `STATE-MACHINE.md`, "Scoring" |
| `activity_log` | One row per action - add-only | `AUDIT.md` |
| `webhook_events` | Every webhook as received - add-only | `AUDIT.md` |
| `call_recordings` | A call's recording at Twilio | `TWILIO.md`, "Recordings and transcripts" |
| `call_transcripts` | A recording's text | `TWILIO.md`, "Recordings and transcripts" |
| `flows`, `flow_questions`, `flow_choices` | The SMS scripts, as rows | `FLOWS.md` |
| `conversation_answers` | Each answer a lead gave by text - add-only | `FLOWS.md` |
| `call_scripts`, `call_steps`, `call_choices` | The robot's script, as rows - every one switched off (040), read by no call, kept as the record behind past calls' answers | `AUTO-CALL-SCRIPT.md`, "The script" |
| `call_answers` | Each answer on a past robot call - add-only; nothing writes it since B54 | `AUTO-CALL-SCRIPT.md`, "Understanding an answer" |
| `call_offers` | Each ring of a lead on hold to someone who came free | `AUTO-CALL-TRANSFER.md`, "The hold line" |
| `call_ai_turns` | Each turn of Seri's conversation - add-only | `AI-AGENT.md` |
| `call_details_heard` | Each detail Seri heard on a call - a name, an email, a number - as heard - add-only | `AI-AGENT.md`, "A detail she keeps - not an ending" |
| `buckets` | One per campaign: antibiotics, so far. Every flow and call script is in one | `BUCKETS.md` |
| `bucket_arrivals` | Each time a person is taken into a bucket - add-only | `BUCKETS.md`; written by `POLLER.md`, and by a call that makes a lead (`PAY-PER-CALL.md`) |
| `call_lists` | An uploaded call list - never deleted | `CALL-LISTS.md` |
| `list_customers` | Each row of a list's file: the file's values, kept, and where the customer stands - never deleted | `CALL-LISTS.md` |
| `list_customer_notes` | A rep's notes on a list customer - add-only | `CALL-LISTS.md` |
| `list_customer_details` | Every version of a list customer's details, from the form, a rep or Seri - add-only | `CALL-LISTS.md`, "The form" |
| `list_texts` | The form's text to a list customer - never deleted | `CALL-LISTS.md`, "The form" |
| `contact_permissions` | Who may be texted or called: each grant, where it came from and when - add-only | `PERMISSIONS.md` |
| `schema_migrations` | Which migration files have run | `WORKFLOW.md`, "Migrations" |

## `users`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `email` | Sign-in address, stored lower-cased so sign-in ignores case | not null, unique | 001 |
| `password_hash` | bcrypt hash (`AUTH.md`) | not null | 001 |
| `name` | Shown on every screen | not null | 001 |
| `role` | `superadmin` or `agent` | not null; check | 001 |
| `is_active` | False once deactivated | not null, default true | 001 |
| `must_change_password` | The next sign-in must set a new password | not null, default false | 001 |
| `session_version` | Copied into every session token at sign-in; a token whose version no longer matches is refused. Bumped on deactivation, a password reset by an admin, a password change and sign-out, which signs the person out everywhere (`AUTH.md`) | not null, default 0 | 001 |
| `last_login_at` | Last sign-in; shown on Admin > Agents | | 001 |
| `created_at`, `updated_at` | | not null, default now() | 001 |
| `ringable_until` | Until when this person's browser can be rung: each open browser says so every 30 seconds, and its word holds two minutes; NULL is not available. Cleared whenever `session_version` is bumped. The present moment, not a record, so not in the activity log (`AUTO-CALL-TRANSFER.md`, "Who is free") | | 016 |
| `taking_calls` | The "Taking calls" switch; turned off at every sign-in and sign-out | not null, default false | 017 |
| `taking_calls_at` | When the switch last changed, either way. Every change is also a `calls.availability_changed` row | | 017 |
| `taking_calls_why` | Why it is as it is now: `by_hand`, `sign_in`, `sign_out`, `missed_transfer` - the server turned it off after the person let a transfer ring out - or `missed_ring` - after they let a call to us ring out (F06). The screen reads it to say "Missed a transfer" or "Missed a call" | `users_taking_calls_why_known` (058; 017's inline check before) | 017, 058 |

## `leads`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `phone` | E.164, `+15551234567`. The only stable identity: EZ Texting's contacts have no id of their own, and send the number without the `+` (`EZTEXTING-API.md`) | not null, unique | 001 |
| `first_name`, `last_name`, `email` | From the contact; may be empty. The agent holding the lead may type them, each change recorded with what it was (`lead.details_saved`, `AGENT-WORKSPACE.md`); the poller never overwrites them | | 001 |
| `assigned_to`, `assigned_at` | Who has claimed the lead, and since when. Both cleared on release; a claim never expires (`AGENT-WORKSPACE.md`) | references `users` | 001 |
| `has_unread_inbound` | A person has to read a reply - the queue's *Inbound reply* (`STATE-MACHINE.md`, "Which replies need a person"; `QUEUE.md`) | not null, default false | 001 |
| `created_at`, `updated_at` | | not null, default now() | 001 |

A lead is the person: where and when they came from is each arrival's
(`bucket_arrivals`) - its source, its `createdAt` at EZ Texting, its bucket and so
its main group. `source`, `group_id`, `group_name`, `ezt_added_at` and the unused
`previous_lead_id` were the lead's own until 045 (B13) removed them, each checked
first against the lead's first arrival.

Indexes: `idx_leads_assigned_to`, `idx_leads_created_at` (001). `idx_leads_received`
(013), the order Admin > Leads listed them in until B11, dropped by 045.

## `conversations`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | | not null, references `leads` | 001 |
| `status` | `open`, `completed`, `expired`, `suppressed`, `review` or `called_in` - begun by someone we did not know ringing us, never asked anything (`PAY-PER-CALL.md`) | not null; check `conversations_status_known` | 001; `called_in` and the check's name 052 |
| `step` | The current question's `position` - 10, 11, 20, 30 - for screens that say "On Q2". Screens name a question by its key (`FLOWS.md`) | no check | 001 |
| `q1`, `q2`, `q3` | The first flow's answers, as numbers. Not read: answers are `conversation_answers` | | 001 |
| `q1_label`, `q2_label`, `q3_label` | The word chosen, beside each number. Not read | | 009 |
| `invalid_count` | Unclear replies so far | not null, default 0 | 001 |
| `score`, `tier` | The running score and its tier, updated on every reply (`STATE-MACHINE.md`, "Scoring") | `score`: not null, default 0; `tier`: check `HOT`, `WARM`, `LOW` | 001 |
| `expires_at` | When the window to reply to the last text closes - set by each successful send, not when the row is made (`STATE-MACHINE.md`, "Expiry") | | 001 |
| `created_at`, `updated_at` | | not null, default now() | 001 |
| `agent_took_over_at` | When an agent first texted the lead while it was open: the questions stop (`STATE-MACHINE.md` rule 2b). A time, not a status, so the status and all that reads it are unchanged | | 003 |
| `completed_at` | When the lead finished the questions, whichever way the flow ended; NULL otherwise. Stamped by `api/reply-flow.ts` the first time the conversation is saved `completed`, and kept on later saves. Admin > Overview counts Completed by it | | 004 |
| `flow_id` | The flow it follows - and so its bucket, the flow's | not null (026), references `flows` | 012 |
| `current_question_id` | The question the lead is on - or stopped at, once expired or in review. NULL once finished, and for a suppressed one | with `flow_id`, references `flow_questions (id, flow_id)`: `conversations_question_in_flow` | 012 |
| `question_sent_at` | When the text the lead has to answer went out; NULL while we owe them one (`STATE-MACHINE.md` rule 2c) | | 012 |
| `end_outcome` | How the flow ended - the last choice's `ending`: `completed`, `offers`, `wants_contact`, `declined`. NULL while open, and for expired, suppressed and review | check | 012 |

Indexes: `one_open_conversation_per_lead`, unique on `lead_id` where `status = 'open'` -
only one open conversation per phone, ever, since `leads.phone` is unique;
`idx_conversations_status`, `idx_conversations_lead_id` (001);
`conversations_id_lead_key`, unique on `(id, lead_id)` - what a call's conversation
references, so it is its own lead's (030).

Rule 2d, a phone call taking the questions over, has no column: it is worked out
from `call_answers`, `calls` and Seri's turns in `call_ai_turns`
(`phoneTookOverAtSql`, `db/lead-state.ts`).

## `messages`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | | not null, references `leads` | 001 |
| `direction` | `inbound` or `outbound` | not null; check | 001 |
| `body` | The text | not null | 001 |
| `ezt_message_id` | Outbound: the id EZ Texting's send returned | unique where outbound: `messages_ezt_message_id_outbound` | 001 |
| `in_reply_to_ezt_id` | Inbound: the webhook's `id` - the id of *our* message being replied to, not of the reply (`EZTEXTING-API.md`). Not unique: a lead may reply twice to one question | | 001 |
| `from_number`, `received_at` | Inbound: the sender, and EZ Texting's arrival time - together the dedupe key, since EZ Texting retries and one phone cannot send twice in a millisecond (`WEBHOOKS.md`) | unique together where inbound: `messages_inbound_dedupe` | 001 |
| `sent_by` | The agent who sent it; NULL for an automated text and for inbound | references `users` | 001 |
| `delivery_status` | `sending` from the row being written until EZ Texting's id is saved; `failed` for a send EZ Texting refused, with no id; NULL once sent. See "Columns with no check" | | 001 |
| `created_at` | | not null, default now() | 001 |

Indexes: `idx_messages_lead_id` on `(lead_id, created_at DESC)` (001);
`idx_messages_agent_sent` on `lead_id` where `sent_by IS NOT NULL` (013).

## `calls`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | The lead the call is to or from; none on a list customer's call | references `leads`; `calls_one_party`: exactly one of it and `list_customer_id` - or neither on a call to us Seri could take, a hidden number's, until the number she hears names its caller (064, F24) | 001; nullable 048 |
| `list_customer_id` | The list customer a list call is to or from (`CALL-LISTS.md`): the robot's, `automated`; theirs to us, `inbound` - a call back (053); or a rep's from their page, `outbound` (054) - any direction since 054 dropped `calls_list_call_automated_or_inbound`. Never with a conversation (`calls_list_call_no_conversation`); Seri's allowed since 059, which dropped `calls_list_call_not_seri` (048) | references `list_customers` (`calls_list_customer_fk`) | 048; inbound 053; outbound 054 |
| `agent_id` | For an agent's call, the agent; for an incoming call, the agent it rang - none when it rang nobody, and while it rings everyone free, until one of them takes it (`takeIncomingCall`); for an automated call, none until a person takes its transfer, then theirs | references `users`; `calls_outbound_has_agent`: `direction <> 'outbound' OR agent_id IS NOT NULL` | 001; nullable 007, reworded 014 |
| `twilio_call_sid` | Twilio's id for the call's **first** leg: the browser's for a call an agent placed, the lead's for one we received, and the lead's leg for an automated call. Unique, which is what makes a retried webhook safe (`ON CONFLICT (twilio_call_sid) DO NOTHING`, `db/calls.ts`) | unique | 001 |
| `started_at` | When Twilio asked us how to connect the call; for an automated call, when its row was written, just before Twilio was asked | | 001 |
| `ended_at` | When Twilio reported the far leg ended - the lead's for a call we placed, the agent's for one we received - or at once for an incoming call that rang nobody; for a ring to everyone free, when the whole ring's end was reported (`/incoming/after`). Also set from Twilio's own record for a call whose end never came, 15 minutes on (`TWILIO.md`, "Calls whose end never came"). NULL while in progress | | 001 |
| `duration_sec` | Seconds of conversation: 0 unless answered (`talkSeconds`, `core/calls.ts`), and kept for a voicemail - how long the agent's message ran | | 001 |
| `outcome` | How the call ended: `answered`, `no_answer`, `busy`, `failed`, `canceled` - mapped from Twilio's statuses - `voicemail` for a call we placed that a machine picked up (an automated one only when Twilio's verdict took it over, `TAKEN_BY_VERDICT_SQL`), and `missed` for an incoming call nobody answered - one that nobody took is never `answered`: 056 put right those the left-open sweep had saved so (E12). NULL while it is going (`CALL_OUTCOMES`, `core/calls.ts`) | no check | 001; `missed` 007; `voicemail` 010 |
| `created_at` | | not null, default now() | 001 |
| `direction` | `outbound` - an agent's, from the browser, to a lead or a list customer (054); `inbound` - a lead calling us, or a call-list customer calling back (053); `automated` - placed by the server, to a lead or a list customer | not null, default `outbound`; check | 007, 014 |
| `answered_by` | Twilio's verdict on who picked up a call we placed: `human`, `machine`, `fax`, `unknown`. NULL for an incoming call, one nobody picked up, or one with no verdict (`TWILIO.md`, "Voicemail") | check | 010 |
| `script_result` | How an automated call ended - named for the robot's script, which wrote it until B54; Seri's calls write it now: `transferred`, `transfer_missed`, `link_sent`, `not_interested`, `opted_out`, `no_response`, `voicemail_left`, `hung_up`, `unanswered`, `not_placed`, `callback_booked`. Written once (`AUTO-CALLS.md`) | check; `calls_script_result_automated_or_seri`: an automated call, or a call to us marked one Seri could take (059, in place of 014's `calls_script_result_automated`) | 014, 022, 059 |
| `held_at` | When an automated call's lead went on hold. A call is waiting while it has one, no result and no end (`AUTO-CALL-TRANSFER.md`, "The hold line") | `calls_held_is_automated` | 019 |
| `ai_started_at` | When Seri took the call - the relay's `setup` | | 022 |
| `ai_knowledge_version` | The version of her knowledge files on that call (`ai/knowledge.ts`) | `calls_ai_started_with_version`: written with `ai_started_at` | 022 |
| `ai_knowledge_key` | The pack she used on that call (`AI-KNOWLEDGE.md`, "Packs") - antibiotics' on every call before 037, filled in by it, and on any she took while 037 deployed, by 045. Written with the version | `calls_ai_started_with_key`: on every call she took, and only on one (045, B13) | 037 |
| `ai_ended_with` | How her part ended: one of her five actions - `transfer_to_agent`, `book_callback`, `send_link`, `opt_out`, `end_call` - or `fallback`, when she failed: a goodbye, and a call back due now. The only record of a fallback, since the call is then saved `callback_booked`, as one she booked. NULL while she talks, or when the lead hung up first (`AI-AGENT.md`) | check; `calls_ai_ended_after_start` | 022 |
| `seri_ready_at` | When the call was found one Seri could take - a call to us nobody took, a list customer's 1, her own transfer nobody took (`MISSED-CALLS.md`). What tells a call of Phase 11 from an older one; nothing writes it before F18 | `calls_seri_ready_not_outbound`: never on an agent's own call | 059 |
| `call_back_of` | Seri's next-day call: the call it returns - one a person hung up on before giving a time (F25, `AUTO-CALLS.md`, "The next-day call"). Nothing writes it before F26 | references `calls` (`calls_call_back_of_fk`); `calls_call_back_automated`: only on an automated call; `calls_one_call_back_per_call`: one per call it returns; left out of `calls_one_automated_per_conversation` | 065 |
| `ai_back_at`, `ai_back_ended_with` | Her comeback on the same call after a transfer nobody took: when it began, and how it ended - one of the endings `ai_ended_with` takes. One per call; nothing writes them before F10 | `calls_ai_back_after_first`: only after her first part ended; `calls_ai_back_ended_after_back`; `calls_ai_back_ended_with_known` | 059 |
| `conversation_id` | The conversation a lead's automated call was placed for - the lead's newest when it was placed, written by `startAutomatedCall` (B15). Filled in by 030 for every older one with its lead's newest conversation started at or before the call; 030 stops if one gets none. NULL on an agent's or an incoming call: a call to or from a person is about the person, not one bucket; and on a list call, which has none | `calls_automated_has_source`: an automated call has it or a list customer (048, in place of 030's `calls_automated_has_conversation`: not null on every automated call); with `lead_id`, references `conversations (id, lead_id)` - the lead's own (`calls_conversation_fk`) | 030, 048 |
| `key_pressed`, `pressed_at` | The key a list customer pressed - `1` for a rep, `2` for the form's text - and when (C15) | `calls_key_pressed_known`; `calls_key_only_list`: the two together, only on a list call | 048 |
| `try_settled_at` | When the call settled its customer's try - written once, by `settleListTry` (`db/list-tries.ts`, C10), whichever path ends the call | `calls_try_settled_only_list`: only on the robot's list call - a call back never settles one (053) | 048 |

`ai_started_at`, `ai_knowledge_version`, `ai_ended_with` and `ai_back_at` are only on an automated call or a call to us (`calls_ai_on_automated_or_inbound`, 059, in place of 022's `calls_ai_is_automated`: automated only); `ai_knowledge_key` is set exactly when `ai_started_at` is (`calls_ai_started_with_key`, 045).

**A robot call names its conversation or its list customer**, always:
`calls_automated_has_source` refuses one with neither - a lead's call has its
conversation, a list call its customer (048; until then 030's
`calls_automated_has_conversation` asked every one for a conversation). The trigger
`calls_conversation_bridge` (030), which gave one written by the code before 030 its
lead's newest while 030 deployed, was dropped by 045 (B13).

**A call with no lead** is a list customer's (048). Every read that joins `leads`
leaves it out by itself; one that reads `lead_id` without the join gets none. The
activity rows of its verdict, hold, end, recording and transcripts name the list
customer instead (C04). Which counts take list calls in - the robot's room, the Dashboard's
Seri numbers - is C05's.

Indexes: `idx_calls_lead_id` (001); `calls_under_way_by_agent` on `agent_id` where
`outcome IS NULL`, read by `FREE_SQL` (017); `calls_on_hold` on `held_at` for the
calls waiting now (019); `calls_ended_by_agent` on `(agent_id, ended_at)`, read by
`JUST_OFF_A_CALL_SQL` (020); `calls_conversation_idx` on `conversation_id`, a
conversation's calls (030); `calls_one_automated_per_conversation`, unique on
`conversation_id` where `direction = 'automated'` and `script_result` is not
`not_placed` - one robot call per conversation, a call Twilio never placed for our
account's reasons left out (030) - a person has one for each conversation: a new
bucket's gets its own call (`AUTO-CALLS.md`, "When a lead is called");
`calls_one_list_call_under_way`, unique on
`list_customer_id` while the call has no `outcome` - one list call under way per
customer. It has no time limit: a call whose end Twilio never reports holds it until
the left-open sweep (`callsLeftOpen`, `db/calls.ts`) closes it from Twilio's record,
or `closeUnplacedCalls` (`db/auto-dial.ts`) one Twilio never confirmed placing;
`calls_list_customer_idx` on `list_customer_id` where set - a customer's calls (048);
`calls_list_call_backs_missed` on `list_customer_id` where it is set, `inbound` and
`missed` - the call backs nobody took, read by the queue's Missed calls card every
five seconds without walking the robot's list calls (055, E10);
`calls_list_ones_missed` on `list_customer_id` where it is set, `automated`, key `1`
and `transfer_missed` - the 1s nobody took that Seri could not, the card's other part
(063, F22).

## `dispositions`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | | not null, references `leads` | 001 |
| `agent_id` | Who saved it | not null, references `users` | 001 |
| `value` | `closed` or `dnc`, the two the route accepts (`core/dispositions.ts`, `DISPOSITIONS`). Older rows may hold a retired value - `sold`, `interested`, `callback_set`, `no_answer`, `voicemail`, `not_interested`, `wrong_number` (`RETIRED_DISPOSITIONS`); they are kept, and still named on screen | not null; no check | 001 |
| `created_at` | | not null, default now() | 001 |
| `reason` | Why it was closed: `sold`, `not_interested` or `wrong_number` (`CLOSE_REASONS`). Null on DNC, on every row from before 025, and on a Closed saved without one while the route still accepts that (`AGENT-WORKSPACE.md`, "Dispositions"). New values, apart from the retired `value`s of the same names | `dispositions_reason_known`: one of the three; `dispositions_reason_only_closed`: null unless `value = 'closed'` | 025 |
| `conversation_id` | The conversation it was saved against: the lead's newest. A Closed counts only while it is still the newest (`CLOSED_SQL`, B19). Filled in by 025 for every older row with the newest started at or before it; 025 stops if an outcome on a lead that has a conversation gets none. Null for a lead with none - and on an outcome the old code saved while 025's deploy ran, between `migrate` and `up` (`AGENT-WORKSPACE.md`, "Dispositions"); such a row is read by 025's rule, never filled in | references `conversations` (`dispositions_conversation_fk`) | 025 |

Index: `idx_dispositions_lead_id` (001).

## `notes`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | | not null, references `leads` | 001 |
| `agent_id` | Who wrote it | not null, references `users` | 001 |
| `body` | The note. The app only adds notes (`AGENT-WORKSPACE.md`, "Notes") | not null | 001 |
| `created_at` | | not null, default now() | 001 |

Index: `idx_notes_lead_id` (001).

## `callbacks`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `lead_id` | The lead it is for - none on a list customer's (060) | references `leads`; `callbacks_one_party`: exactly one of it and `list_customer_id` | 001; nullable 060 |
| `list_customer_id` | The list customer it is for (F08): Seri's kind only, booked on a call of theirs - the Missed calls card's, never My Callbacks' | references `list_customers` (`callbacks_list_customer_fk`); `callbacks_list_customer_ai_only` | 060 |
| `agent_id` | Whose call back it is. Only Seri's may have none - open to everyone until someone takes it | references `users`; `callbacks_agent_unless_ai` | 001, 022 |
| `scheduled_at` | When to call | not null | 001 |
| `done_at` | When it was finished; NULL while open | | 001 |
| `created_at` | | not null, default now() | 001 |
| `reason` | `booked` - a person booked it; `missed_call` - the system booked it for the agent a missed call rang; `ai_booked` - Seri booked it on an automated call | not null, default `booked`; check | 008, 022 |
| `booked_by_call_id` | The call Seri booked it on - only on hers | references `calls`; `callbacks_ai_names_its_call` | 022 |
| `note` | Seri's one-line reason for whoever calls - "Wants to order antibiotics" - only on hers, written once | `callbacks_note_is_ai`; `callbacks_note_length`, 1 to 200 characters | 023 |

Indexes: `idx_callbacks_agent_id` on `(agent_id, scheduled_at)` (001);
`idx_callbacks_open_missed_call` on `lead_id` for open `missed_call` ones - one open
per lead is a rule of the SQL that books it (`db/calls.ts`), not a constraint
(008); `idx_callbacks_lead_id` (013); `callbacks_one_per_ai_call`, unique on
`booked_by_call_id`, so Twilio asking twice books once (023);
`callbacks_one_open_per_list_customer`, unique on `list_customer_id` while open - one
open per list customer (060).

## `dnc_list`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `phone` | E.164. A row needs no lead: a STOP from a number we hold no lead for is blocked too (`WEBHOOKS.md`) | not null, unique | 001 |
| `reason` | `ezt_opt_out`, `sms_stop`, `agent_disposition`, `call_opt_out` or `list_removed` - a list customer's Remove from list, C24 (`db/dnc.ts`) | not null; no check | 001 |
| `added_at` | When it was blocked | not null, default now() | 001 |
| `released_at`, `released_reason` | When and why the block was lifted: `sms_start`, or `dev_test` on a laptop. **Only a row with `released_at IS NULL` blocks anything** | | 002 |

A row is never deleted, so the table can show which numbers were blocked and
when, if the client is ever asked to prove it. A block is lifted by filling in
`released_at`; blocking the number again reuses the row and empties it, and what
the row said before is kept in the `dnc.blocked` activity row (`AUDIT.md`). Every
read - the poller, `sendMessage`, the Admin > Leads status, placing a call, the
callback a missed call would book - filters on `released_at IS NULL`. Who blocked
a number is that activity row's actor; there is no `added_by` column, and none is
planned.

## `settings`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `key` | | primary key | 001 |
| `value` | Always text; each reader parses its own and falls back when it cannot | not null | 001 |
| `updated_at` | When it last changed | not null, default now() | 001 |

The rows are under "`settings` rows", below. Rows are read on every use, so a
migration that changes one takes effect without a restart. They are shown
read-only on Admin > Configuration and changed by migration (`ADMIN.md`).

## `scoring_rules`

Not read: points are on `flow_choices`. Kept as it was.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 001 |
| `code` | `responded`, `completed`, `q1_1` ... `q3_3` | not null, unique | 001 |
| `label` | `Q1: Supplements` | not null | 001 |
| `question` | 0 for a flat award (`responded`, `completed`), else 1-3 | not null | 001 |
| `choice` | `'1'`, `'2'` or `'3'`; NULL for a flat award | | 001 |
| `points` | | not null | 001 |
| `updated_at` | | not null, default now() | 001 |

## `tiers`

| Column | What | Constraint | Migration |
|---|---|---|---|
| `name` | `HOT`, `WARM`, `LOW` | primary key | 001 |
| `min_score`, `max_score` | The band: 75-100, 45-74, 1-44. A score of 0 has no tier | not null | 001 |
| `sort_order` | 1, 2, 3 | not null | 001 |
| `updated_at` | | not null, default now() | 001 |

## `activity_log`

Add-only: the trigger `activity_log_add_only` refuses every update and delete. The
actions and what each keeps are `AUDIT.md`'s.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 006 |
| `at` | When | not null, default now() | 006 |
| `actor_id` | Who did it; NULL when the system did - the poller, a webhook, Twilio | references `users` | 006 |
| `action` | What, as `area.verb`: `lead.picked_up` (`core/activity.ts`, `ACTIVITY_ACTIONS`) | not null; no check | 006 |
| `lead_id` | The lead it was done to, when there is one | references `leads` | 006 |
| `subject_user_id` | The user it was done to: the agent whose claim was released, the account deactivated | references `users` | 006 |
| `list_customer_id` | The list customer it was done to, as `lead_id` names a lead (`CALL-LISTS.md`): written by `recordActivity` (`listCustomerId`), by every record copied from a `calls` row - a list call's names its customer, never a lead (`activityInsertWithCustomerSql`, C04) - and by `blockNumber` for the customer its caller names (`AUDIT.md`, "How a record is written") | references `list_customers` (`activity_log_list_customer_fk`) | 047 |
| `detail` | What would otherwise be lost, as JSON | not null, default `{}` | 006 |

Indexes: `activity_log_lead_idx`, `activity_log_actor_idx`, `activity_log_action_idx` (006);
`activity_log_picked_up_idx` on `(lead_id, at)` where `action = 'lead.picked_up'` -
who was picked up when, which the queue reads on every request for the people held
for a second bucket (`TWO_BUCKETS_SQL`; `QUEUE.md`, "How fast it is"; 038);
`activity_log_list_customer_idx` on `(list_customer_id, at)` where it is set - a
list customer's history (047).

## `webhook_events`

Add-only: `webhook_events_add_only`. What is kept, and why `JSON`, is `AUDIT.md`,
"The raw webhook archive".

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 006 |
| `received_at` | | not null, default now() | 006 |
| `source` | `eztexting` or `twilio` | not null; no check | 006 |
| `path` | The route, without the secret path segment | not null | 006 |
| `payload` | The body as the server read it | not null, `JSON` | 006 |

Index: `webhook_events_received_idx` on `(source, received_at)` (006).

## `call_recordings`

A recording row never changes. The audio stays at Twilio.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 011 |
| `call_id` | | not null, references `calls` | 011 |
| `recording_sid` | Twilio's id, `RE…` | not null, unique - Twilio retries the callback | 011 |
| `duration_sec` | | not null, default 0 | 011 |
| `channels` | Two for a recorded call: the agent on one, the lead on the other | not null, default 1 | 011 |
| `created_at` | | not null, default now() | 011 |

Index: `idx_call_recordings_call` (011).

## `call_transcripts`

Written by the worker (`worker/transcripts.ts`); only moves forward, and its text,
once there, is never rewritten.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 011 |
| `call_id` | | not null, references `calls` | 011 |
| `recording_id` | | not null, unique, references `call_recordings` | 011 |
| `status` | `pending` - asked of the worker; `queued` - Twilio has it; `completed`; `failed` | not null, default `pending`; check | 011 |
| `transcript_sid` | Twilio's id, `GT…`, once Twilio has accepted it | unique | 011 |
| `sentences` | `[{ "speaker": "agent" \| "lead", "text": "...", "startSec": 1.2 }]`, in order | `JSONB` | 011 |
| `attempts`, `error` | Tries so far, and the last error | `attempts` not null, default 0 | 011 |
| `created_at`, `updated_at`, `completed_at` | | `created_at`, `updated_at`: not null, default now() | 011 |

Indexes: `idx_call_transcripts_call`; `idx_call_transcripts_open` on `status` for
`pending` and `queued` (011).

## `flows`, `flow_questions`, `flow_choices`

The SMS scripts. What each column does in a flow, and the rules the database
enforces, are `FLOWS.md`'s; the flow new leads get is in `FLOWS.md`, "The
antibiotics flow".

**`flows`** (012, 026)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key |
| `key` | Stable name for code and logs: `antibiotics` | not null, unique |
| `name` | | not null |
| `responded_points` | Awarded once, on the first reply | not null, check `> 0` |
| `completed_points` | Awarded when the flow ends by a choice whose ending is `completed` | not null, default 0 |
| `review_body` | Sent after a second unclear reply | not null |
| `is_active` | The flow its bucket's new leads are given | not null, default false; `flows_one_active_per_bucket`: at most one per bucket (026) |
| `created_at` | | not null, default now() |
| `bucket_id` | The bucket it is a flow of. `wellness` and `antibiotics` are both antibiotics' | not null, references `buckets` (`flows_bucket_fk`) (026) |

**`flow_questions`** (012)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key; unique `(id, flow_id)` |
| `flow_id` | | not null, references `flows` |
| `key` | `q1`, `q2`; `q1-a` for a sub-question | not null; unique `(flow_id, key)` |
| `position` | Order, in tens - 10, 20, 30, with 11 for a sub-question; the lowest is first | not null; unique `(flow_id, position)` |
| `body` | The question as the lead reads it; may contain `{first_name}` | not null |
| `clarify_body` | Sent for a reply that is not one of the choices | not null |
| `heading` | What the screens call the answer: `Next step` | not null |

**`flow_choices`** (012)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key |
| `flow_id` | The question's flow, repeated so both questions can be held to it | not null, references `flows` |
| `question_id` | | not null; with `flow_id`, references `flow_questions (id, flow_id)` |
| `choice` | What the lead types: `1`, `2`, `3` | not null; unique `(question_id, choice)` |
| `label` | What the screens show: `Talk to an agent` | not null |
| `words` | Also accepted as the whole reply, any case | not null, default `{}` |
| `points` | | not null, default 0 |
| `reply_body` | Sent on this answer, before the next question if there is one | |
| `next_question_id` | Where the lead goes next | with `flow_id`, references `flow_questions (id, flow_id)`: `flow_choices_next_in_flow` |
| `ending` | `completed`, `offers`, `wants_contact` or `declined` | check; `flow_choices_next_or_end`: exactly one of `next_question_id` and `ending` |

## `conversation_answers`

One row per answer a lead gave by text, with the question's and choice's words and
points as they were then. Add-only: `conversation_answers_add_only`.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 012 |
| `conversation_id` | | not null, references `conversations` | 012 |
| `lead_id` | | not null, references `leads` | 012 |
| `question_id` | | not null, references `flow_questions` | 012 |
| `question_key`, `position`, `heading` | Copied from the question | not null | 012 |
| `choice`, `label`, `points` | Copied from the choice | not null | 012 |
| `message_id` | The text it was read from. NULL only on a row migration 012 copied from the old columns | references `messages` | 012 |
| `created_at` | When it was given - on a copied row, when its conversation was last saved | not null, default now() | 012 |

A question is answered once in a conversation: unique `(conversation_id,
question_id)`. Index: `conversation_answers_lead` (012).

## `call_scripts`, `call_steps`, `call_choices`

The robot's script, as rows - its own tables, not the SMS flow's
(`AUTO-CALL-SCRIPT.md`, "The script", which also has the script's words). **Kept as a
record, read by no call** (B54): migration 040 switched every script off, and the rows
stay, since past robot calls' answers point at their steps and choices
(`call_answers`) and the timeline shows them by those rows.

**`call_scripts`** (015, 026)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key |
| `key`, `name` | `antibiotics` | not null; `key` unique |
| `no_response_body` | Said, and the call ended, when a step is not understood twice | not null |
| `is_active` | The script its bucket's robot calls used until B54 - false on every row since 040, and read by no call | not null, default false; `call_scripts_one_active_per_bucket`: at most one per bucket (026) |
| `bucket_id` | The bucket it is the script of. A bucket may have none; every bucket's calls are Seri's (B54) | not null, references `buckets` (`call_scripts_bucket_fk`) (026) |
| `created_at` | | not null, default now() |

The voice, the stop words and line, the voicemail, the link text and the hold and
busy lines were the script's too, until 035 and 036 copied them to its bucket
(`buckets`, B50, B53) and 045 (B13) removed the script's copy, checked equal first.

**`call_steps`** (015)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key; unique `(id, script_id)` |
| `script_id` | | not null, references `call_scripts` |
| `key` | `q1`, `q2` | not null; unique `(script_id, key)` |
| `position` | Order, in tens; the lowest is first | not null; unique `(script_id, position)` |
| `heading` | What the screens call it: `Offer` | not null |
| `body` | What is said | not null |
| `repeat_body` | Said when the answer is not understood the first time; asks for keys | not null |

**`call_choices`** (015)

| Column | What | Constraint |
|---|---|---|
| `id` | | primary key |
| `script_id` | The step's script, repeated so both steps can be held to it | not null, references `call_scripts` |
| `step_id` | | not null; with `script_id`, references `call_steps (id, script_id)` |
| `key` | The key that picks it, `0`-`8` - 9 is always stop | not null, check; unique `(step_id, key)` |
| `label` | `Yes` | not null |
| `words` | What may be said for it, found as whole words in the sentence (`core/answers.ts`) | not null, default `{}` |
| `reply_body` | Said on this answer | not null |
| `next_step_id` | Where it leads | with `script_id`, references `call_steps (id, script_id)`: `call_choices_next_in_script` |
| `ending` | `transfer`, `send_link` or `declined` | check; `call_choices_next_or_end`: exactly one of `next_step_id` and `ending` |

## `call_answers`

One row per answer on a robot call of the script's - written until B54, kept as their record. Add-only: `call_answers_add_only`.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 015 |
| `call_id`, `lead_id`, `step_id` | | not null; reference `calls`, `leads`, `call_steps` | 015 |
| `step_key` | Copied from the step | not null | 015 |
| `attempt` | 1 when first asked, 2 when asked again | not null, check 1 or 2 | 015 |
| `heard` | What Twilio heard; NULL when nothing was said | | 015 |
| `confidence` | How sure Twilio was, 0 to 1; NULL when it sent none | check 0-1 | 015 |
| `digits` | Keys pressed; NULL when none | | 015 |
| `result` | `choice`, `unclear`, `silence` or `opt_out` | not null, check | 015 |
| `choice_key`, `choice_label` | The choice, with its label as it was then - only for `choice` | check: present exactly for a choice | 015 |
| `created_at` | | not null, default now() | 015 |

One answer per asking: unique `(call_id, step_id, attempt)`, so a request Twilio
sends twice saves one row. Index: `call_answers_lead` (015).

## `call_details_heard`

One row per detail Seri heard on a call to us (F13; `MISSED-CALLS.md`): written the
moment she hears it (`saveHeard`), as heard - a read-back confirmed is a new row.
Add-only (`AUDIT.md`): `call_details_heard_add_only` refuses every change and delete.
What it fills - a lead's empty fields, a list customer's new email - is written in
the same transaction (F15; `AI-AGENT.md`, "A detail she keeps").

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 061 |
| `call_id` | The call she heard it on | not null, references `calls` (`call_details_heard_call_fk`) | 061 |
| `field` | `first_name`, `last_name`, `email`, `callback_number` - the only fields she may take | `call_details_heard_field_known` | 061 |
| `value` | As she heard it | not null, 1 to 200 characters (`call_details_heard_value_length`) | 061 |
| `confirmed` | She read it back and they said it was right | not null, default false | 061 |
| `heard_at` | When | not null, default now() | 061 |

Index: `call_details_heard_call_idx` on `(call_id, id)` - a call's details, in order.

## `call_offers`

Each time a lead waiting on hold rang one person who came free. Written before
Twilio is asked and ended once: the trigger `call_offers_end_once` refuses any
other change and `call_offers_never_deleted` every delete - which is also how a
lead is never offered twice to one person.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 020 |
| `call_id` | The lead's automated call | not null, references `calls` | 020 |
| `agent_id` | Who was rung | not null, references `users` | 020 |
| `offered_at` | | not null, default now() | 020 |
| `ended_at`, `outcome` | How it ended: `taken`, `declined`, `missed` (rang out), `failed` (the ring never completed - Twilio's `failed` or `canceled`, or cut short by the voicemail message), `hung_up`, `expired` (never heard back), `unsent` (never rung - Twilio would not take the redirect, or the call was not ours to ring) | check; `call_offers_ended_with_outcome`: both or neither | 020 |

Indexes: `call_offers_one_live_per_call` and `call_offers_one_live_per_agent`,
unique while open - one ring at a time per lead and per person; `call_offers_by_call`
on `(call_id, agent_id)` (020).

## `call_ai_turns`

One row per turn of Seri's conversation on an automated call, in order by `id` -
for the agent who takes the transfer or the call back. The words are kept here and
never in the logs. Add-only: `call_ai_turns_add_only`. What the relay writes, turn
by turn, is `AI-AGENT.md`'s.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 022 |
| `call_id` | | not null, references `calls` | 022 |
| `who` | `lead`, `seri`, `action` (how she ended it, as its `handoffData` JSON) or `system` (the relay's own note: a sentence replaced, an action refused, the stop words heard, a fallback) | not null, check | 022 |
| `text` | What was said - her words without the voice's tone tags (`ai/tone.ts`); a key pressed as `(pressed 1)` | not null | 022 |
| `latency_ms` | On Seri's turns: from the lead's words reaching us to her first sentence going out | check `>= 0`; only on `seri` | 022 |
| `created_at` | | not null, default now() | 022 |
| `data` | The brain's record of a reply, under the note `Record of the reply (the brain)`: the policy's `version`, how the lead was `understood` (`fast`, `openai`, `early`, `refused`), the `acts`, the `moves`, and the call's `record` before and once `decided`. Not the conversation, but some words are in it - an approved answer's text, the time said back and the one first asked for, and the first two words of her last two replies (`openings`), which can be the lead's name. A call whose line dropped picks up from the last one (`recordFromTurns`, `ai/brain.ts`) | `JSONB`; `call_ai_turns_data_on_system`: only on `system` | 024 |

Index: `call_ai_turns_call` on `(call_id, id)` (022).

## `buckets`

One row per campaign - the EZ Texting group its leads arrive in, its text
questions, its call lines, what Seri knows for it. What a bucket is, and the
columns each later ticket adds, are `BUCKETS.md`'s; the app runs one,
antibiotics. Every flow (`flows.bucket_id`) and call script
(`call_scripts.bucket_id`) is in one, and a conversation is in its flow's.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 026 |
| `key` | Stable name for code: `antibiotics`. A log line carries the id, `bucketId` - `bucketKey` or `name` would be redacted (`LOGGING.md`, "Redaction") | not null, `buckets_key_unique` | 026 |
| `name` | What the screens show: "Antibiotics" | not null, `buckets_name_unique` | 026 |
| `created_at` | | not null, default now() | 026 |
| `missed_call_text` | The text a lead whose call nobody answered is sent (`INCOMING-CALLS.md`, "A missed call"); `{first_name}` filled in. Antibiotics' copied from `settings.message_missed_call` | not null | 033 |
| `missed_call_speech` | The line that lead hears before the call ends. Antibiotics' the words the code spoke before 033 | not null | 033 |
| `texts_on` | Its texts switched on: the poller reads its main group only then, and the first-question retry and the resend take its conversations only then (`POLLER.md`, "A cycle"; `OPENERS.md`). Off, its people wait in its group; switched on, the next read takes in and texts them all. Changed by `npm run bucket -- texts <key> on\|off`, each change in `activity_log` (`bucket.switched`). Antibiotics' on; every other bucket's off until switched on (B26) | not null, default false | 043 |
| `calls_on` | Its calls switched on - Seri's, the one switch for them since B58: the dialler calls its leads only then, and only with a pack and her key - her calls to its leads only: a call to us (F47) and her next-day call (F48) go whatever it says (`callableBucketSql`, `SERI_CALLS_BUCKET_SQL`; `AUTO-CALLS.md`, "A bucket's switch"). Changed by `npm run bucket -- calls <key> on\|off` or the Calls card on Admin > Configuration - on refused without her key or a pack - each change in `activity_log` (`bucket.switched`). Antibiotics' on (034); 044 kept it on only where Seri's own switch, `ai_agent_on`, was on too | not null, default false | 034, 044 |
| `calls_since` | When its calls were last switched on: its leads whose conversation began before it are called after every bucket's new ones - the later of it and `settings.auto_calls_since` counts. Antibiotics' copied from `auto_calls_since`, or null when that was missing or not a time as the worker writes it; overwritten at each switch-on, the time it replaced kept in `bucket.switched` | | 034 |
| `opt_out_words`, `opt_out_body` | Its call lines (B50): the words that stop a call - or the key 9 - and the line said then. Antibiotics' copied from its active script | not null | 035 |
| `voicemail_body` | Left after the beep; `{callback_number}` is read digit by digit. Antibiotics' copied from its script | not null | 035 |
| `link_text` | Texted on a "yes" to the link on a call. Antibiotics' copied from its script | not null | 035 |
| `voice` | The voice Twilio says a call's own lines in - a list call's, and the voicemail, hold and busy lines around Seri's; not Seri's own (B53). Antibiotics' copied from its active script; Google's Chirp3-HD "Leda" since 050, in place of "Kore" (`bucket.voice_changed`) | not null | 036, 050 |
| `hold_body`, `hold_next_body`, `hold_place_body` | A "yes" put on hold, and the lead's place in line: "You are next.", "You are number {place} in line." Antibiotics' copied from its script | not null; `buckets_hold_place_says_place`: says `{place}` | 036 |
| `busy_body` | A "yes" nobody took, and nobody coming. Antibiotics' copied from its script | not null | 036 |
| `call_back_voicemail_body` | Left when Seri's next-day call reaches a machine (F28): `{first_name}` ("Hi Ana," or "Hi,"), `{called_day}`, `{callback_number}`. Antibiotics' the line Jeel checked; a new bucket's a default with no brand until its own is written | not null, a default; `buckets_call_back_voicemail_has_number`: says `{callback_number}` | 066 |
| `knowledge_key` | Its Seri knowledge pack - a key in the registry compiled in (`PACKS`, `AI-KNOWLEDGE.md`, "Packs"), checked at the api's start. Antibiotics' `antibiotics`; empty, no pack yet, and Seri never calls the bucket | `buckets_knowledge_key_shape`: small letters, digits and underscores, a letter first | 037 |
| `ezt_group_id`, `ezt_group_name` | Its main EZ Texting group, where the partner adds its leads (`BUCKETS.md`, "Finding people"), by the account's id and name as last seen. Antibiotics' filled from `EZT_GROUP` by the worker, by itself, once; any bucket's set by `npm run bucket -- group <key> "<name>"`, only with 16 characters at most so its in-app group's name fits - the code's rule. A rename on the account is followed by id. Each change in `activity_log` (`bucket.group_set`, `bucket.group_renamed`). Empty until set | `buckets_ezt_group_id_unique`; `buckets_ezt_group_whole`: both or neither; `buckets_ezt_group_name_length`: 1 to 25 | 041 |
| `ezt_in_app_group_id`, `ezt_in_app_group_name` | Its in-app group, "<main group> - In app", where the app moves each person it has taken in (B24) - found on the account by that name, or created with a note, once (`ensureInAppGroup`, first by the switch-over, B25): `bucket.group_set` or `bucket.in_app_group_created`. Empty until then | `buckets_ezt_in_app_group_id_unique`; `buckets_ezt_in_app_group_whole`; `buckets_ezt_in_app_group_name_length`; `buckets_ezt_groups_differ`: never the main group | 041 |
| `ezt_group_missing_since`, `ezt_in_app_group_missing_since` | When the worker's look last found that group's id gone from the account - null while it is there. Set and cleared by the look, each an `activity_log` row (`bucket.group_missing`, `bucket.group_found`); health is degraded while set | `buckets_ezt_group_missing_held`, `buckets_ezt_in_app_group_missing_held`: only for a group held | 041 |
| `switched_over_at` | When the bucket's switch-over finished (`POLLER.md`, "The switch-over", a record, B25): everyone in its main group from before the two-group read moved without a text. 042 left it empty only for antibiotics on a database with a past; filled once, with `bucket.switched_over` in `activity_log`. Read by nothing since its code went (B55); kept as the record of when. Defaults to now, so a bucket made later never needs one | default `now()` | 042 |

The group ids are unique and the names are not: EZ Texting keeps its own names
unique, and a gone group keeps here the name it had, which a new group on the
account may then take. No bucket's main group is another's in-app group - the
code's rule, the rows locked (`heldElsewhere`, `core/bucket-groups.ts`).

## `bucket_arrivals`

One row each time a person is taken into a bucket - so which buckets a person is
in, and since when. The poller writes one for each person it takes in, in the
same transaction (`takeIn`, `db/take-in.ts`, B23; `POLLER.md`), with what
`decideArrival` made of them; an incoming call from someone we hold no lead for
writes one too, `started` with `source = 'called_in'` (`startIncomingCall`,
`PAY-PER-CALL.md`); one already arrived in the bucket and not yet moved
is skipped - with one bucket, every phone it holds. What
the results mean, and the moves, are `BUCKETS.md`'s. A lead's "Received" and
"Source" are its newest arrival that made the person new (B11; `QUEUE.md`, "When a
lead was received").

Add-only (`AUDIT.md`): `bucket_arrivals_never_deleted` refuses every delete, and
`bucket_arrivals_moved_once` every change but filling an empty `moved_at` - once.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 028 |
| `lead_id` | Who arrived | not null, references `leads` (`bucket_arrivals_lead_fk`) | 028 |
| `bucket_id` | In which bucket | not null, references `buckets` (`bucket_arrivals_bucket_fk`) | 028 |
| `arrived_at` | When we took them in - a lead from before 028, its "Received" then: `COALESCE(ezt_added_at, created_at)` | not null, default now() | 028 |
| `ezt_added_at`, `source` | The contact's `createdAt` and `source` at EZ Texting, as they were then. A lead its own call made: no `ezt_added_at`, and `source` our own `called_in` | | 028 |
| `result` | `started`, `blocked` - the two written today - `held`, `wrong_number`, `mid_flow` | not null, `bucket_arrivals_result_known` | 028 |
| `conversation_id` | The conversation it started: a `started` arrival's, and a new blocked lead's suppressed one. Its lead's, in its bucket - the trigger `bucket_arrivals_conversation_matches` refuses another's. The opener retry's day counts from it (`conversationArrivedSql`, B14) | references `conversations` (`bucket_arrivals_conversation_fk`); `bucket_arrivals_started_has_conversation` | 028 |
| `moved_at` | When the person was moved to the bucket's in-app group, "<main group> - In app" (`markArrivalMoved`) - or, after a whole read of the main group without them, settled: no longer waiting to be moved (`settleArrivals`, B24). At the switch-over (B25, its code gone in B55) it was filled for each person from before as they were moved without a text, and for the rest when it finished. A lead its own call made (`source = 'called_in'`) has it filled as it is written: they never came from a group (E04, E08). Empty while they wait, and then the poller only moves them | | 028 |

Indexes: `bucket_arrivals_one_unmoved`, unique on `(lead_id, bucket_id)` while
`moved_at` is NULL - one arrival not yet moved per person and bucket (028);
`bucket_arrivals_received_idx` on `(lead_id, (result IN ('started', 'held')) DESC,
arrived_at DESC, id DESC)`, with `result` and `source` included - a lead's "Received"
arrival, read from the index alone (029, in place of 028's
`bucket_arrivals_lead_newest_idx`); `bucket_arrivals_arrived_idx` on `(arrived_at)`,
the arrivals since a moment (029); `bucket_arrivals_held_idx` on `(lead_id,
arrived_at)` where `result = 'held'` - the held arrivals, which the queue reads on
every request (`TWO_BUCKETS_SQL`, B28; 038).

**Filled in by 028:** one arrival for each lead with a conversation, from its first
conversation - `started`, or `blocked` when that was suppressed - in that
conversation's bucket, with the lead's `source` and `ezt_added_at`; not moved. A
lead with no conversation, which only a script makes, has none. A lead the old
code took in between 028's `migrate` and `up` (`DEPLOY.md`, "Deploying") had none
either: 045 (B13) filled each in by the same rule.

## `call_lists`

One row per uploaded call list (`CALL-LISTS.md`): a file of the client's past
customers that the robot calls with the list's message. Never deleted:
`call_lists_never_deleted` (`refuse_change()`). Nothing reads it before C07.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 047 |
| `name` | What the Lists page shows | not null; `call_lists_name_length`: 1 to 100 characters | 047 |
| `bucket_id` | Whose calls these are: the bucket's voice, and the room it shares with Seri's (`CALL-LISTS.md`, "What a list call shares with Seri's") | not null, references `buckets` (`call_lists_bucket_fk`) | 047 |
| `file_name` | The uploaded file's name, as the browser gave it | | 047 |
| `caller_name` | The name the calls give, `{caller_name}` - a person's name, typed at upload, so never in the code | not null; `call_lists_caller_name_length`: 1 to 50 | 047 |
| `message`, `ask_line`, `form_sent_line`, `voicemail_line`, `last_voicemail_line`, `goodbye_line`, `form_text` | The list's seven lines (`CALL-LISTS.md`, "The lines"), written at upload from the code's defaults | each not null | 047 |
| `state` | `draft`, `calling`, `paused`, `done`, `cancelled` | not null, default `draft`; `call_lists_state_known` | 047 |
| `created_by` | Who uploaded it | not null, references `users` (`call_lists_created_by_fk`) | 047 |
| `created_at` | | not null, default now() | 047 |
| `started_at`, `done_at` | When it was started, and when it was done | | 047 |

## `list_customers`

One row per row of a list's file, set aside or not (`CALL-LISTS.md`, "Set aside").
A list customer is never a lead. The file's values and where the row sits are never
written over, nor a form's code once given: `list_customers_file_kept` refuses it,
and `list_customers_never_deleted` every delete. The rest changes as the list runs,
each change recorded in `activity_log` by the code that makes it (C04 on). Nothing
reads it before C07.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 047 |
| `list_id` | | not null, references `call_lists` (`list_customers_list_fk`) | 047 |
| `row_number` | Its line in the file, from 1 after the header: the file's order | not null; `list_customers_one_per_row`: unique with `list_id` | 047 |
| `customer_id`, `first_name`, `email`, `phone_given`, `product` | The file's values, as it gave them | kept by `list_customers_file_kept` | 047 |
| `phone` | The number as read, E.164; none when it could not be read | kept; `list_customers_phone_read`: none exactly for a bad number - the upload writes `set_aside` in the insert itself, so it holds row by row | 047 |
| `set_aside` | Why it is never called: `dnc`, `bad_number`, `duplicate`, `already_lead`, `other_list` | `list_customers_set_aside_known`; `list_customers_set_aside_never_called`: a row set aside has no try, no call not placed, no result and no form | 047 |
| `tries` | Calls that counted as a try (`CALL-LISTS.md`, "Tries") | not null, default 0; `list_customers_tries_counted`: at least 0 | 047 |
| `not_placed` | Calls in a row Twilio never placed for our own reasons | not null, default 0; `list_customers_not_placed_counted`: at least 0 | 047 |
| `next_try_at` | When it is due again | | 047 |
| `result` | `reached`, `form_sent`, `form_filled`, `not_reached`, `stopped_dnc`, `stopped_lead`; none while still to call | `list_customers_result_known` | 047 |
| `status`, `status_from`, `status_by`, `status_at` | How the customer wants to hear from the client - `sms`, `email`, `remove` - set by a `rep` or the `form`, who, and when | `list_customers_status_known`; `list_customers_status_from_known`; `status_by` references `users` (`list_customers_status_by_fk`); `list_customers_status_by_whom`: the three together, with `status_by` exactly when a rep set it | 047 |
| `email_checked`, `email_checked_by`, `email_checked_at` | The email a rep confirmed, who and when - the results show it confirmed only while it is still the newest (C24, C25) | `email_checked_by` references `users` (`list_customers_email_checked_by_fk`); `list_customers_email_checked_by_whom`: the three together | 047 |
| `form_code`, `form_expires_at` | The form's link - an unguessable code - and when it stops working - written by a 2, with the key (`listCallResult`, C17) | `list_customers_form_whole`: both or neither; `list_customers_form_code_key`: unique where set; the code kept once set | 047 |

Indexes: `list_customers_due_idx` on `(list_id, not_placed, tries, row_number)`
where `set_aside` and `result` are NULL - who is due in a list, in its order;
`list_customers_phone_idx` on `phone` - a number in another list, on the DNC list or
a lead's (047).

## `list_customer_notes`

A rep's notes on a list customer, as `notes` on a lead. Add-only:
`list_customer_notes_add_only`.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 047 |
| `list_customer_id` | | not null, references `list_customers` (`list_customer_notes_customer_fk`) | 047 |
| `author_id` | | not null, references `users` (`list_customer_notes_author_fk`) | 047 |
| `body` | | not null | 047 |
| `created_at` | | not null, default now() | 047 |

Index: `list_customer_notes_customer_idx` on `(list_customer_id, created_at)` - a
customer's notes, oldest first (047).

## `list_customer_details`

Every version of a list customer's details - from the form, a rep on their page, or
Seri on a call to us - the newest being the customer's details (`CALL-LISTS.md`, "The
form"). Add-only: `list_customer_details_add_only`. Written by `saveFormAnswers`
(`db/list-form.ts`, C18) - a version per submission through the customer's link - by
`saveDetails` (`db/list-customers.ts`, C24), a rep's, `source` `rep`, only when it
differs from the newest, and by `saveHeardEmail` (`db/list-customers.ts`, F15), Seri's,
`source` `seri`, only for a confirmed email that differs from the newest.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 049 |
| `list_customer_id` | | not null, references `list_customers` (`list_customer_details_customer_fk`) | 049 |
| `source` | `form` - the customer's own answers - `rep`, or `seri` (062) | not null; `list_customer_details_source_known` | 049; `seri` 062 |
| `user_id` | The rep who saved them | references `users` (`list_customer_details_user_fk`); `list_customer_details_by_whom`: set exactly for `rep` | 049 |
| `call_id` | The call Seri heard it on | references `calls` (`list_customer_details_call_fk`); `list_customer_details_seri_names_its_call`: set exactly for `seri` | 062 |
| `phone` | E.164 | `list_customer_details_phone_shape`: `+` and 8 to 15 digits | 049 |
| `email`, `street`, `apt`, `city` | | `list_customer_details_lengths`: 1 to 200 characters where set | 049 |
| `state` | Two letters: a state's, or DC | `list_customer_details_state_shape`: two capitals | 049 |
| `zip` | 5 digits, or 9 for a ZIP+4, stored without its dash | `list_customer_details_zip_shape` | 049 |
| `contact_by` | How they want to hear from the client, `sms` or `email` - asked on the form only; a rep sets the customer's status instead (`list_customers.status`) | `list_customer_details_contact_by_known`; `list_customer_details_contact_by_form`: set exactly for `form` | 049 |
| `created_at` | | not null, default now() | 049 |

Index: `list_customer_details_customer_idx` on `(list_customer_id, created_at
DESC)` - a customer's newest details first (049).

## `list_texts`

The form's text to a list customer (`CALL-LISTS.md`, "The form") - not in
`messages`, whose rows are a lead's. One per customer that has not failed: a text
EZ Texting refused stays, and a later press sends a new one (C17). The trigger
`list_texts_state_only` lets an update write only the state - once, away from
`sending` - and EZ Texting's id - once, when it comes; `list_texts_never_deleted`
refuses every delete. Written by `sendFormText` (`db/list-texts.ts`, C17): the row
before the send, then its answer.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key | 049 |
| `list_customer_id` | | not null, references `list_customers` (`list_texts_customer_fk`) | 049 |
| `body` | The words as sent, the link in them | not null | 049 |
| `state` | `sending` while EZ Texting is asked; `sent`; `failed`, refused; `blocked`, the number on the do-not-call list, so nothing went | not null, default `sending`; `list_texts_state_known` | 049 |
| `ezt_message_id` | EZ Texting's id for the text | written once | 049 |
| `created_at` | | not null, default now() | 049 |

Index: `list_texts_one_live_per_customer`, unique on `list_customer_id` where
`state` is not `failed` (049).

## `contact_permissions`

One row per permission a phone was given - `call` or `text` - by the event that
gave it, written in that event's transaction (`PERMISSIONS.md`): an arrival
(`recordArrival`) - from EZ Texting call and text, from a call to us call; an upload
(`createList`) - call for each customer with a phone; a 2 pressed (`listCallResult`)
- text. Read by `mayTextSql` and `mayCallSql` (`backend/src/db/permissions.ts`).

Add-only (`AUDIT.md`): `contact_permissions_add_only` refuses every change and
delete.

| Column | What | Constraint | Migration |
|---|---|---|---|
| `id` | | primary key, bigserial | 057 |
| `phone` | The phone it is for, E.164 - the lead's or the list customer's | not null | 057 |
| `kind` | `call` or `text` | not null, `contact_permissions_kind_known` | 057 |
| `source` | `ezt_arrival`, `called_us`, `list_upload`, `pressed_2` - and what each gives: EZ Texting both, an upload and a call to us a call, a 2 a text | not null, `contact_permissions_source_known`, `contact_permissions_source_gives_kind` | 057 |
| `arrival_id`, `list_customer_id`, `call_id` | The event it came from - an arrival for `ezt_arrival` and `called_us`, a list customer for `list_upload`, the call a 2 was pressed on for `pressed_2`; only that one | references `bucket_arrivals`, `list_customers`, `calls`; `contact_permissions_names_its_event` | 057 |
| `granted_at` | When - the event's time | not null, default now() | 057 |

Indexes: `contact_permissions_once_per_arrival`, `_once_per_customer` and
`_once_per_call`, unique on the event and `kind` - one grant of a kind per event;
`contact_permissions_phone_idx` on `(phone, kind)`, how every check reads it.

**Filled in by 057:** every arrival's grants, dated `arrived_at`; every list
customer with a phone, a call, dated by its list's `created_at`; every 2 pressed, a
text, dated `pressed_at`.

## `schema_migrations`

Made by `backend/scripts/migrate.js`, not by a migration. The runner takes an
advisory lock, runs each `.sql` file not yet listed, in filename order, each in
its own transaction, and records it; a file is never run twice.

| Column | What | Constraint |
|---|---|---|
| `name` | The file name: `012_flows.sql` | primary key |
| `applied_at` | When it ran | not null, default now() |

## `settings` rows

| Key | What | Seeded | Read by |
|---|---|---|---|
| `poll_interval_seconds` | Seconds between worker cycles; read every tick | `60` (001); `30` (005) | `worker/index.ts`, `db/sql.ts` |
| `ezt_last_read_at` | When the poller last read EZ Texting, failed contacts or not - what health and Admin > Leads' "Synced" call the last poll (`LOGGING.md`, "Health endpoint"). The time is in `value` and `updated_at` alike | no migration: the poller writes it, through `markEztRead` (B06) | `db/poll-state.ts`, `db/health.ts`, `db/leads.ts` |
| `expiry_days` | Days a lead has to reply to a text | `7` (001) | `db/sql.ts` (`readExpiryDays`) |
| `max_invalid_before_review` | Unclear replies before a conversation goes to review | `1` (001) | `api/reply-flow.ts` |
| `question_1`-`question_3`, `message_clarify_1`-`message_clarify_3`, `message_thanks`, `message_review`, `message_stop` | The first flow's words. Not read: a flow's words are in its rows, and EZ Texting sends its own STOP confirmation | 001 | nothing |
| `auto_call_hours_start`, `auto_call_hours_end`, `auto_call_time_zone`, `auto_call_days` | When automated calls go out | `11:00`, `17:00`, `America/Phoenix`, `mon,tue,wed,thu,fri` (015) | `db/call-script.ts` (`readCallHours`) |
| `auto_call_wait_minutes` | How long after the first text, with no reply, a lead is called | `60` (015) | `db/call-script.ts` |
| `auto_call_ring_seconds` | How long people free ring for a "yes" | `25` (015) | `readRingSeconds` |
| `auto_call_hold_max_minutes` | The hold line's safety stop, for a call Twilio never reported as ended | `10` (015) | `readHoldMaxSeconds` |
| `auto_call_min_confidence` | The confidence the robot's script needed to trust a spoken answer. Unread since B54, which removed the script; kept | `0.4` (015) | nothing since B54 |
| `auto_call_offer_ring_seconds` | How long a lead on hold rings the person who came free | `20` (020) | `readOfferRingSeconds` |
| `auto_call_calls_per_person` | Automated calls at once for each person free; a value that is not a whole number from 1 to 10 is read as 5 | `5` (021) | `readCallsPerPerson` |
| `auto_calls_on` | Whether the worker last started with automated calls on | no migration: the worker writes it | `db/auto-dial.ts` |
| `auto_calls_since` | When automated calls were last switched on: leads that arrived after it are called first (`AUTO-CALLS.md`, "Leads already waiting"). Each switch-on overwrites it; `auto_calls.switched_on` keeps the time it replaced | no migration: the worker writes it | `db/auto-dial.ts` |
| `list_call_tries` | Tries per list customer; a value that is not a whole number from 1 to 10 is read as 5 (`CALL-LISTS.md`, "Tries") | `5` (047) | `readListCallTries` (`db/call-script.ts`): who is due, who is stopped, and each settling (`db/list-dial.ts`, C10) |
| `call_lists_on` | The server's switch for list calls: only the word `true` is on. Off, no list starts and no list call is placed - so a deploy before Phase 9's own rang nobody | `false` (047); `true` from 051, Phase 9's deploy (C29), recorded `list_calls.switched` | `readCallListsOn` (`db/call-script.ts`): the Lists route says whether list calls are on (C07); a list's start and resume are refused while it is off (`moveList`, C08) |

## Seeded rows

| Table | What the migrations put in it | Described in |
|---|---|---|
| `tiers` | HOT 75-100, WARM 45-74, LOW 1-44 (001) | `STATE-MACHINE.md`, "Scoring" |
| `scoring_rules` | The first flow's points: Responded +10, Completed +10, Q1 5/10/15, Q2 30/20/5, Q3 35/25/10 (001) | not read |
| `flows`, `flow_questions`, `flow_choices` | `wellness`, the first flow, inactive, built from the rows above; `antibiotics`, active - the flow new leads get (012) | `FLOWS.md`, "The antibiotics flow" |
| `call_scripts`, `call_steps`, `call_choices` | `antibiotics` (015, 018, 019), switched off by 040 | `AUTO-CALL-SCRIPT.md`, "The script" |
| `buckets` | `antibiotics`, "Antibiotics" - every flow and call script in it (026) | `BUCKETS.md` |
| `settings` | The rows above | "`settings` rows" |

## Columns with no check

These take any value the code writes; the database would accept a typo. The
values are fixed in code instead.

| Column | Values written | Fixed in |
|---|---|---|
| `dispositions.value` | `closed`, `dnc`; older rows a retired value | `core/dispositions.ts` |
| `calls.outcome` | `answered`, `voicemail`, `no_answer`, `busy`, `failed`, `canceled`, `missed` | `core/calls.ts` |
| `dnc_list.reason` | `ezt_opt_out`, `sms_stop`, `agent_disposition`, `call_opt_out`, `list_removed` | `db/dnc.ts` |
| `dnc_list.released_reason` | `sms_start`, `dev_test` | `db/dnc.ts` |
| `messages.delivery_status` | `sending`, `failed`, NULL. It stays `sending` when the write after a successful send failed (it counts as sent), or when the send timed out unanswered - it may have gone, so it is neither marked failed nor retried. No status is ever read back from EZ Texting | `db/outbound.ts`, `db/failed-sends.ts` |
| `activity_log.action` | `ACTIVITY_ACTIONS` | `core/activity.ts` |
| `webhook_events.source` | `eztexting`, `twilio` | `db/activity.ts` |
| `list_customers.customer_id`, `first_name`, `email`, `phone_given`, `product` | Whatever the file held, as text: they are the client's values, kept as given | the upload's reading of the file (C06) |
| `call_lists` lines | Any text; their placeholders and length are checked when they are saved | the lines' check (C09) |
| `settings.value` | Text for every key. `expiry_days = 'banana'` is accepted; its reader takes it as 7, as each reader falls back to its default on a value it cannot use. A deliberate trade at this scale, not an oversight | each reader (`db/sql.ts`, `db/call-script.ts`) |

## How to add an entry

1. Write a new numbered migration in `backend/src/db/migrations/` - the next number
   is in `WORKFLOW.md`, "Where the files stand" - following `WORKFLOW.md`,
   "Migrations". Never edit one that has run on
   production.
2. In the same commit, change this doc: the table's section (a new section and a
   row in "Tables" for a new table), its constraints and indexes with their names,
   a "`settings` rows" row for a new setting, and a History line.
3. A rule the database enforces is proved by a live check against a real Postgres
   (`backend/scripts/live-checks.sh`); a migration that changes existing rows, by
   an upgrade check as well (`TESTING.md`, "Upgrade checks").

## History

- 2026-12-29 · `buckets.calls_on`: her calls to its leads only (F47, F48) · docs read against the code
- 2026-12-27 · Migration 066: `buckets.call_back_voicemail_body`, antibiotics' filled; a default with no brand for any other · F28
- 2026-12-27 · Migration 065: `calls.call_back_of`, one next-day call per missed call, left out of the robot's one call per conversation; `calls_seri_ready`, the next-day read's candidates. No row changed · F25
- 2026-12-27 · Migration 064: `calls_one_party` lets a call to us Seri could take name nobody - a hidden number's - until she hears a number. No row changed · F24
- 2026-12-27 · `calls_list_ones_missed`, the Missed calls card's index for a list customer's 1 nobody took · 063, F22
- 2026-12-26 · `list_customer_details`: `source` `seri`, `call_id` (062) · F15
- 2026-12-26 · `call_details_heard`, new (061) · F13
- 2026-12-26 · `callbacks.list_customer_id`, `lead_id` nullable, one open per list customer (060) · F08
- 2026-12-26 · `calls`: Seri's columns on a call to us and a list customer's call, `seri_ready_at`, her comeback's columns (059) · F07
- 2026-12-26 · `users.taking_calls_why`: `missed_ring`, the check named `users_taking_calls_why_known` (058) · F06
- 2026-12-26 · `contact_permissions`, new: who may be texted or called · F01
- 2026-12-24 · `001` to `056`; `calls.outcome`: every inbound call saved `answered` with no agent made `missed`, each kept in `call.outcome_corrected` · 056, E12
- 2026-12-24 · `001` to `055`; `calls_list_call_backs_missed`, the Missed calls card's index · 055, E10
- 2026-12-24 · `001` to `054`; `calls`: a rep's call to a list customer, `outbound`, since `calls_list_call_automated_or_inbound` was dropped · 054, E11
- 2026-12-22 · `001` to `053`; a lead made by a call - its arrival, `source = 'called_in'`; a lead's name and email typed by its agent; `inbound` for a list customer's call back · docs audit, Phase 10
- 2026-12-22 · `calls`: a list customer's call may be inbound, a call back (`calls_list_call_automated_or_inbound`); `calls_try_settled_only_list` keeps a settled try to the robot's calls · 053, E09
- 2026-12-22 · A lead its own call made arrives with `source = 'called_in'`, where `pay_per_call` was - no row on any server had it · E08
- 2026-12-22 · `bucket_arrivals.moved_at` filled as it is written for a pay-per-call caller's arrival · E04
- 2026-12-22 · `conversations.status` takes `called_in`; its check named `conversations_status_known` · 052, E02
- 2026-12-17 · Migration 051: `call_lists_on` turned on with Phase 9's deploy, recorded (`list_calls.switched`); `001` to `051` · C29
- 2026-12-17 · `001` to `050`; `settleListTry` in `db/list-tries.ts`; the four `ai_*` columns' checks; `call_scripts` 015 and 026, its `bucket_id` row in the table; `list_removed`; `schema_migrations.applied_at` once; a few not-null and default constraints · audit
- 2026-12-16 · Migration 050: every bucket on Google's "Kore" voice moved to "Leda", each move recorded (`bucket.voice_changed`) - chosen by ear in C28's walk · Jeel
- 2026-12-16 · `dnc_list.reason` `list_removed`; a rep's details versions written (C24) · C24
- 2026-12-15 · `list_customer_details` written by the form; `list_customers.status` and `result` by a submission · C18
- 2026-12-15 · `list_texts` written by `sendFormText`; `list_customers.form_code` and `form_expires_at` by a 2 (`listCallResult`) · C17
- 2026-12-15 · `list_call_tries` and `calls.try_settled_at`: their readers and writer · C10
- 2026-12-15 · `call_lists_on` read by a list's start and resume · C08
- 2026-12-15 · `call_lists_on` read by `readCallListsOn` · C07
- 2026-12-15 · `activity_log.list_customer_id`'s writers: `recordActivity`, every record copied from a call, `blockNumber` - no migration · C04
- 2026-12-15 · Migration 049: `list_customer_details`, every version of a list customer's details from the form or a rep, add-only; `list_texts`, the form's text, one per customer that has not failed, only its state and EZ Texting's id written after, never deleted · C03
- 2026-12-15 · Migration 048: a call is a lead's or a list customer's (`calls.list_customer_id`, `lead_id` nullable, `calls_one_party`); a list call automated, with no conversation and never Seri's; `calls_automated_has_source` in place of `calls_automated_has_conversation`; `key_pressed`, `pressed_at` and `try_settled_at`, a list call's alone; one list call under way per customer, with no time limit. No row changed · C02
- 2026-12-15 · Migration 047: `call_lists`, `list_customers` and `list_customer_notes` - lists and customers never deleted, the file's values and a form's code kept, notes add-only; `activity_log.list_customer_id`; the settings rows `list_call_tries` (`5`) and `call_lists_on` (`false`). Additive: nothing reads them yet · C01
- 2026-12-12 · `schema_migrations.applied_at`, which `migrate.js` has always made, written down - it was missing here
- 2026-12-12 · Migration 046: the settings rows `ezt_poll_checkpoint` (where the date-based poll read back to; its last value kept in `bucket.switched_over`) and `poll_overlap_minutes` (how far behind it it read again, `5`) deleted once every bucket's switch-over is finished; it stops while one is not, or while no record keeps the checkpoint. `switched_over_at` read by nothing since, kept as the record of when · B55
- 2026-12-12 · Migration 045: what moved removed - `leads.source`, `group_id`, `group_name`, `ezt_added_at`, `previous_lead_id`, `idx_leads_received`; `flows.ezt_group`; `calls_conversation_bridge`; the settings rows `message_missed_call` (the missed-call text until 033) and `ai_agent` (Seri's switch until 039); the script's nine copied lines. A lead with no arrival given one by 028's rule first; it stops where an old copy differs from its new home. `calls.ai_knowledge_key` required on every call she took (`calls_ai_started_with_key`, in place of `calls_ai_key_only_when_started`) · B13
- 2026-12-06 · Migration 044: `buckets.ai_agent_on` joined into `calls_on` and dropped - calls on only where both were on, each bucket's two kept in `activity_log` (`bucket.switches_joined`); `calls_since` as it was. Was: "`ai_agent_on` - Seri's switch for it (B35): its calls go to her only while on, and only with a knowledge pack; changed by `npm run ai-agent` or the Seri card, each change an `ai_agent.switched` row; antibiotics' copied from `settings.ai_agent`; not null, default false; 039" · B58
- 2026-12-03 · `buckets.texts_on` (043): antibiotics' on, every other bucket's off · B26
- 2026-12-03 · `buckets.switched_over_at` (042): antibiotics left to switch over on a database with a past; `ezt_poll_checkpoint` read by the switch-over until it is done, it and `poll_overlap_minutes` deleted in B55; an arrival from before marked moved by the switch-over · B25
- 2026-12-03 · `bucket_arrivals.moved_at` filled by the two-group read - moved, or settled after a whole read without them; `ezt_poll_checkpoint` and `poll_overlap_minutes` no longer read or written · B24
- 2026-12-03 · Migration 041: each bucket's two EZ Texting groups by id and name, and when each was found gone - all empty until set; additive · B21
- 2026-12-02 · Migration 040: every `call_scripts` row switched off - no call reads a script; the script tables and `call_answers` kept as the record of past robot calls; `settings.auto_call_min_confidence` unread. Untrue since: `is_active` "the script its bucket's robot calls use", `calls_on` "only with a call script active", `ai_agent_on` "off, its script takes them", `ai_ended_with`'s fallback "the script took over"; and the lead said the migrations ran `001` to `029` · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · Migration 039: `buckets.ai_agent_on`, Seri's switch per bucket - antibiotics' copied from `settings.ai_agent`, on only when it said exactly `on`, every other bucket's off; it stops if there is no antibiotics bucket or the copy is not the row's. The settings row kept, unread, for the old code while it deploys; B13 deletes it · B35
- 2026-12-01 · Migration 038: `bucket_arrivals_held_idx` and `activity_log_picked_up_idx`, partial indexes for the queue's people held for a second bucket - indexes only, nothing written · B28
- 2026-11-30 · Migration 037: `buckets.knowledge_key`, antibiotics' `antibiotics`; `calls.ai_knowledge_key`, `antibiotics` on every call Seri took, only on such a call - required with it from B13 · B36
- 2026-11-30 · Migration 036: `buckets.voice`, `hold_body`, `hold_next_body`, `hold_place_body` (saying `{place}`, as on the script) and `busy_body`, each bucket's copied from its active script; it stops if a bucket has none. The script's five kept for the old code, dropped by B13 · B53
- 2026-11-30 · Migration 035: `buckets.opt_out_words`, `opt_out_body`, `voicemail_body` and `link_text`, each bucket's copied from its active script; it stops if a bucket has none. The script's four kept for the old code, dropped by B13 · B50
- 2026-11-30 · Migration 034: `buckets.calls_on`, antibiotics' on and every other bucket's off, and `calls_since`, antibiotics' copied from `settings.auto_calls_since` - only in the worker's own form, null otherwise, which orders the calls the same · B34
- 2026-11-30 · Migration 033: `buckets.missed_call_text` and `missed_call_speech`, antibiotics' copied from `settings.message_missed_call` and the code's line; it stops if another bucket exists or the copy differs; the settings row kept for the old code, deleted by B13 · B33
- 2026-11-30 · `dispositions.conversation_id` read by `CLOSED_SQL`: a Closed counts for its conversation; a null one by 025's rule, no migration · B19
- 2026-11-30 · Migration 032: `call_scripts_one_active` (015), at most one active script in all, dropped - one per bucket (026) is the rule, as each call reads its own bucket's · B18
- 2026-11-30 · Migration 031: `calls_one_automated_per_lead` (014) dropped - one robot call per conversation (030) is the rule. It was unique on `lead_id` where `direction = 'automated'` and `script_result` is not `not_placed` · a person back for a new bucket counts as a new lead, with its own call · B17
- 2026-11-29 · Migration 030: `calls.conversation_id`, filled in for every automated call, required on one, the lead's own; one automated call per conversation beside one per lead; the bridge for the code still running while it deploys · a call knew only its lead, and B16-B18 need its conversation · B15
- 2026-11-29 · `bucket_arrivals.conversation_id` read: the opener retry's 24 hours and the resend's window count from the arrival that started the conversation; no migration · B14
- 2026-11-28 · Migration 029: `bucket_arrivals_received_idx` and `bucket_arrivals_arrived_idx`, in place of `bucket_arrivals_lead_newest_idx` - "Received" and "Source" read from the arrivals; `leads.source`, `ezt_added_at` and `idx_leads_received` read by no screen since · B11
- 2026-11-28 · `bucket_arrivals` (028): each time a person is taken into a bucket, add-only but for `moved_at`, with one arrival per existing lead; `leads.source` and `ezt_added_at` copied to it · which buckets a person is in had no home, and a phone that came back left no trace · B09
- 2026-11-28 · `flows_one_active` dropped (027): one active flow per bucket, no longer one in all - the code asks for a bucket's · B08
- 2026-11-28 · `buckets` (026), with antibiotics; `flows.bucket_id` and `call_scripts.bucket_id`, and one active flow and script per bucket beside the one-overall indexes the code still relies on; `conversations.flow_id` required · the database knows buckets before any code reads them · B07
- 2026-11-28 · `dispositions.conversation_id` can be null on an outcome the old code saved during 025's deploy; the two poll rows' readers and writers corrected - the checkpoint is the newest contact seen, `db/health.ts` reads its value, and `ezt_last_read_at` is written through `markEztRead` · review of B01-B06
- 2026-11-28 · `settings` row `ezt_last_read_at`, the poller's own · health and "Synced" read when EZ Texting was read, not when the checkpoint moved - which a failed contact now holds back · B06
- 2026-11-28 · `dispositions.reason` and `dispositions.conversation_id`, with their checks and foreign key (025); the next number is left to `WORKFLOW.md`, "Where the files stand", rather than written here too · B04
- 2026-11-28 · "How to add an entry", step 3: a migration that changes existing rows is proved by an upgrade check as well, so a backfill is tried on the old shape of the data · B03
- 2026-11-27 · Rewritten as a reference: one section per table, from migrations 001-024. `dispositions.value`'s current values given as `closed` and `dnc` - the old text listed DNC among the retired ones. `ezt_poll_checkpoint`, `auto_calls_on`, `auto_calls_since` and `schema_migrations` added; the claims, unread-reply, take-over, LOW-tier, repeat-lead and connection notes handed to their owners; `expiry_days = 'banana'` no longer said to fail where it is read - every reader falls back to 7 since review M17 · D09
- 2026-11-17 · Migration 024: `call_ai_turns.data`, the new brain's record of each reply, only on a `system` turn · A31
- 2026-11-12 · Migration 023: `callbacks.note`, Seri's reason, and `callbacks_one_per_ai_call` · A15
- 2026-11-11 · Migration 022: Seri's part of a call (`ai_started_at`, `ai_knowledge_version`, `ai_ended_with`), the result `callback_booked`, `call_ai_turns`, the `ai_booked` call back with `booked_by_call_id` and no agent until taken, and the `ai_agent` setting · A08
- 2026-11-02 · Migration 021: `auto_call_calls_per_person`, 5 - on production that day about 200 calls put 3 leads through to a person · T29
- 2026-10-22 · Migration 020: `call_offers`, `calls_ended_by_agent`, `auto_call_offer_ring_seconds` · T17
- 2026-10-20 · Migration 019: the place on hold in the script's words, `calls.held_at`, `calls_on_hold` · T16
- 2026-10-18 · Migration 018, after T12's first real call: the opening says the offer before the question and no longer "This is an automated call"; "won't" and "didn't" written out, as Kore's "won't" sounded like "will"; the voice changed from `Polly.Joanna-Neural` to Google Chirp3-HD Kore. It stops unless each row it changes is as 015 left it · T12, T13
- 2026-10-18 · Migration 017: `taking_calls`, `taking_calls_at`, and `taking_calls_why` (added to 017 before it reached production, T15c); `calls_under_way_by_agent` · T10
- 2026-10-18 · Migration 016: `users.ringable_until` · T9
- 2026-10-18 · Migration 015: the call script as rows, `call_answers`, and the `auto_call_*` settings · T6
- 2026-10-18 · Migration 014: the `automated` direction, `script_result`, `calls_one_automated_per_lead`; `calls_outbound_has_agent` reworded. On 2026-10-29, before release, the index left out `not_placed` calls, so an account problem never uses up a lead's call · T4, T28
- 2026-10-06 · Migration 013: `idx_callbacks_lead_id`, `idx_messages_agent_sent`, `idx_leads_received` - with 50,000 leads each was a read of a whole table, or a sort of every lead, on every refresh (`QUEUE.md`, "How fast it is")
- 2026-10-05 · Migration 012: flows as rows; `antibiotics` the active flow, the first flow kept inactive as `wellness`; every answer copied into `conversation_answers`; `step`'s 1-3 check dropped; `q1`-`q3`, their labels, `scoring_rules` and the question, clarification, stop, thanks and review settings no longer read; `message_missed_call` reworded for eDrugstore. Copied answers carry their conversation's last save time and no `message_id`, as the old columns never recorded either; production held no leads when 012 ran, so there are none there · `FLOWS.md`
- 2026-10-02 · Migration 011: `call_recordings` and `call_transcripts`; migration 010: `calls.answered_by` · `TWILIO.md`
- 2026-10-01 · Migration 009: `q1_label`-`q3_label`, the word chosen; migration 008: `callbacks.reason`; migration 007: `calls.direction`, no `agent_id` for an incoming call, `message_missed_call`
- 2026-10-01 · Migration 006: `activity_log`, `webhook_events`, `refuse_change()`; the foreign keys to `leads` stop cascading, so deleting a lead would no longer delete its texts, calls and notes · `AUDIT.md`
- 2026-09-29 · Migration 005: the poll interval from 60 to 30 seconds, only where it was still the seeded 60
- 2026-09-28 · Migration 004: `conversations.completed_at`, so Admin > Overview counts a lead under the day it finished rather than the day it arrived - then, when the third answer arrived; since 012, whichever way the flow ends. Filled in for completed conversations from the thanks text's time, or `updated_at` when the thanks failed - all five local completed conversations took their thanks' time exactly. The two Phase 3 migrations, 003 and 004, merged into 003 (neither had run on production): `agent_took_over_at`, and clearing the `has_unread_inbound` flags the old every-reply rule left - a message waits for a person only if nothing was sent after it, checked on seeded old-style flags first
- 2026-09-28 · `dispositions.value`: new rows only `closed` or `dnc`; the earlier values retired, their rows kept; no migration, as the column has no check · `AGENT-WORKSPACE.md`, "Dispositions"
- 2026-09-23 · The disposition values found in `DESIGN-PROMPT.md` section 3 - Interested, Callback set, No answer, Voicemail, Not interested, Wrong number, DNC
- 2026-09-22 · Migration 002: `dnc_list.released_at` and `released_reason` - a START lifts a block without deleting it · `STATE-MACHINE.md`, "Opting back in"
- 2026-09-19 · `leads.previous_lead_id` left in place, unused: one person is one lead, a re-delivery becomes a new conversation on it, and "seen before" is worked out from earlier conversations, so `leads.phone` stays unique. It was kept until it was known whether a re-delivered contact's `createdAt` moves - checked 2026-11-27, it does not (`EZTEXTING-API.md`) - and goes with the buckets work · `BUCKETS.md`, B13
- 2026-09-15 · `leads.assigned_at` added to 001, so a superadmin can tell a lead claimed two minutes ago from one held since last week
- 2026-09-14 · `users.session_version` and `last_login_at` added to `001_init.sql` itself, as 001 had not yet run on RDS. A local database made from the earlier 001 lacks them: recreate it (`docker compose down -v`, `up -d`, `npm run migrate` - this deletes local data), or add them with `ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;` and `ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;`
- 2026-09-14 · Migration 001, the starting schema, seeded with the mockup's defaults: the copy, the points, the tiers, a 60-second poll and a 5-minute overlap
