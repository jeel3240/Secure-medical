# AI agent on the automated call (Phase 7)

**Status:** In progress - every part built (A01-A34) and live on production (A22; Jeel, 2026-12-02), her first real calls not yet seen - no new leads are arriving for now; then A23. Her switch per bucket since B35, joined into the bucket's one Calls switch since B58, both on production since 2026-12-12 (B46). The build: [the tracker](ai-agent-tickets/README.md).

Seri, from eDrugstore, is an AI agent who runs every lead's automated call (`AUTO-CALLS.md`) from the first word - a call-list customer's call (Phase 9) is never hers, it says the list's fixed lines (`CALL-LISTS.md`): a bucket's leads are called only while its calls are switched on - one switch, and a call is hers (B58). She opens the call, gives the offer, answers questions, handles objections, and ends every call with one of five actions - a person now, a call back at a time the lead picks, the link, an opt-out, or a goodbye. What follows that action - the transfer, the hold line, the link text, the block, voicemail - is the robot call's own code. There is no fixed script behind her (B54): when she cannot take a call, or fails, the lead hears a goodbye and a person calls them back. This doc is the call around her; how each reply is made is [AI-BRAIN.md](AI-BRAIN.md), what Twilio and the relay say to each other [AI-RELAY.md](AI-RELAY.md), and what she knows [AI-KNOWLEDGE.md](AI-KNOWLEDGE.md). All her code is in `backend/src/ai/`.

## How it works

### 1. How Seri talks on the call

```
Lead speaks
   → Twilio turns speech into text (Deepgram)
   → our server, over a WebSocket (the relay): the stop check, who is there,
     then her brain - understand, decide, speak - writes her reply as text, streamed
   → our server checks each sentence
   → Twilio speaks it (ElevenLabs voice)
   → the lead hears Seri
```

Twilio's `<Connect><ConversationRelay>` does the listening and speaking; OpenAI only thinks, in text; our server sits in the middle and sees every word both ways. Twilio provides the ElevenLabs voice and Deepgram, so the only accounts are Twilio's and OpenAI's - the key is the client's. The settings - Aria's voice, Flux listening for the end of a thought, stopped only by speech, keys and speaker events sent - are `RELAY_SETTINGS`, in `AI-RELAY.md`, "The settings"; the tone she gives each line is "The tones" there.

**Why ConversationRelay, and not OpenAI's voice-to-voice model** - compared from published tests:

| | ConversationRelay + OpenAI text | OpenAI Realtime |
|---|---|---|
| Speed on real phone calls | About 1 second; Twilio's own test, 0.5 s typical | About 1 second. Faster in the lab, but one independent test of real agents measured 1.6 s on average |
| The lead talking over her | Built in: Twilio says exactly which words the lead heard before cutting in | Built in, but developers report it stops on "hmm" and "okay", and struggles in the first seconds of a call |
| Each sentence checked before it is said | Yes | Not really: it relies on instructions |
| Fits the robot call's code | The session ends into a normal TwiML `action` URL, so the transfer, hold line and link are reused as they are | The call has to be redirected out of a raw audio stream |

#### How a reply is made

`backend/src/ai/conversation.ts`, one `Conversation` per call, behind the relay:

- **Each thing the lead says:** first the stop check, at once and without OpenAI - the bucket's stop line (B50), then `end` as `opt_out`. Then who is there now (`whoIsThere`, section 3); a failure to read it counts as nobody, so she never promises a transfer. Then the brain, with the call's history: her greeting as Twilio said it, each lead turn with the note of who is there (`leadMessage`), her replies as the lead heard them.
- **The stop check** (`saysStop`, `core/answers.ts`): the call's bucket's stop words (`buckets.opt_out_words`, B50), read for a conversation - a phrase ("stop calling", "remove me", "don't call") anywhere in what the lead said, a single word ("stop", "unsubscribe") only on its own ("Stop.", "No, stop", "Stop it, please"). So "Do I need to stop my other medicine?" is hers to answer, not an opt-out. Key 9 is a stop too. A stop in other words is caught by the brain's understand step and ends the same way.
- **Her reply, a sentence at a time:** the words are cut into sentences as they arrive (`SentenceSplitter`, `sentences.ts` - "Dr." and "3 p.m." end none); each is checked (`checkSentence`, section 6) and sent the moment it is whole. A sentence the check replaces gets the specialist line for who is there in its place, and is the last of that reply; any action in it waits, since the line asks a question.
- **After her first question, the rest of her reply waits for its end.** If she ends it with an action that waits for the lead's answer - every action but a stop (`waitsForAnswer`, `actions.ts`) - it is never said; otherwise it is said then, while the question is still being spoken, so nothing is slower.
- **Her action** is checked again (`toHandoff`, section 3). Taken: the last line the relay adds when she gave none (`lineToAdd`), the reply closed, then `end` with the action as `handoffData` - Twilio says the whole line first. A goodbye, the link or a call back first waits for Twilio's verdict on who answered (section 2). Refused: the brain was wrong (`ai_policy.guard`) - the refusal is kept in the history, and she speaks again at once without the action, or waits for the lead when her reply asked something; after two refusals in a row she waits.
- **Talked over:** her reply stops at once, the request to OpenAI aborted, and nothing more of it is sent; the history keeps only what Twilio says the lead heard. **Heard anyway:** when Twilio says nothing was heard but her first sentence went out two seconds or more before (`HEARD_ANYWAY_MS`), that sentence counts as heard (`ai_relay.heard_anyway`); sooner, none of it. Only her last reply is touched, whether still being written or all sent.
- **The lead says more before she answers:** what she was writing is dropped, and one reply answers all of it; what she had already said stands.
- **The call over** - a hang-up, the beep: nothing more of a reply is said or carried out, and the sentences already sent are kept as her turn.
- **Kept, every turn** (`call_ai_turns`): her greeting; each lead turn and key; each of her replies as said - her words, without tones - with `latency_ms`, from the lead's words reaching us to her first sentence going out; the relay's own lines, "One moment...", "Hello, are you still there?" and a goodbye, as hers; the notes and her action (`AI-RELAY.md`, "The notes kept as turns"). **Never in the logs:** `ai_relay.reply` holds only its times, how many sentences, whether one was replaced, the filler, the action, how it stopped and how many sentences went unsaid.

### 2. The AI runs the whole call

| | On her call |
|---|---|
| The lead picks up | `/auto/answer` connects the call to her |
| Voicemail | Twilio's machine detection runs beside the call, and a beep replaces it with the voicemail message (`AUTO-CALLS.md`, "Voicemail"); her ending actions wait for the verdict (below) |
| "Stop" | Her `opt_out` - and the relay's own stop check on every lead turn, whatever the AI would say |
| Transfer, hold line, busy line, link text | Unchanged: her action ends the session, and `/auto/ai-after` runs the robot call's code |
| She cannot take it, or fails | A goodbye, and a call back due now (below; section 3) |

#### The call goes to her

`/auto/answer` (`backend/src/api/twilio-webhooks.ts`), once it knows the request names our call:

- **Every call is hers** (B53, B54): her stop line and words, the voicemail, the link and her transfer's hold and busy lines are the call's bucket's (`buckets`, B50, B53). There is no robot script (`AUTO-CALL-SCRIPT.md` is its record).
- **Who takes the call** - `seriGreeting` (`backend/src/ai/answer.ts`): for her own call to a lead, the call's bucket's Calls switch; for her next-day call (F48) and a call that came to her with nobody to take it - a call to us, a list customer's 1, her comeback - never the switch (F47: one bucket switched off silenced her for every caller); and the key, read on every call (`callCallsOnSql`, `onWithKey`, section 7; per bucket since B35, the one switch since B58), and the knowledge pack of the call's bucket (B40). On, and the bucket's pack compiled in: the call goes to her. **She cannot take it** - off, never set, or on without `OPENAI_API_KEY` (which logs `ai_agent.no_key`, once); or the bucket has no pack, or names one the build lacks, so she knows nothing of its brand or offer. The dialler calls no such bucket (`callableBucketSql`, `AUTO-CALLS.md`), so this is a switch turned off, or a key taken out, between placing the call and its answer: "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!" in the bucket's voice, the call ends `callback_booked`, and a call back due now, open to everyone, is booked with it - the same as her failing (section 3) - logged `auto_call.seri_unavailable` (warn), then `auto_call.callback_booked` with `because: 'seri_unavailable'`. The switch unreadable - the database failing - ends the call quietly, as any failure there does.
- **What Twilio is told** - `seriTwiml` (`backend/src/integrations/twilio.ts`): her relay's address, the settings, her greeting - "Hi, is this Dana?" with the lead's first name, "Hi there!" without one; on a call to us her own (F14, below, "How a call goes") - and our row as a `<Parameter>` (`AI-RELAY.md`, "The TwiML"). The relay builds the same greeting from the same name as her first turn. Twilio says it as soon as the relay is connected - no second of quiet first.
- **The call is placed exactly as any robot call** (`automatedCallRequest`), voicemail detection included. Logged: `auto_call.answered`, `to: 'seri'`.
- **The relay** (`backend/src/ai/relay.ts`) is a WebSocket on the api's own server at `/api/ai/relay`, attached in `api/index.ts` only with automated calls and calling on. A connection must be signed by Twilio for that address (`AI-RELAY.md`, "Who may connect"), and its first message must be `setup`, within 10 seconds, naming our row. First it reads what the call needs (`callSettings(callId)`): its bucket's lines - her stop line and words (B50) - and its bucket's knowledge pack (`buckets.knowledge_key`, B40), and the agents' hours. No lines - only a row that is not the robot's call - closes the session before she starts (`ai_relay.no_lines`, 1011); so does no pack, or a key the build lacks (`ai_relay.no_pack`) - a fault, as such a call is never sent to her (`seriGreeting`). She takes the call with that pack, out of all of them the relay is handed (`loadPacks()`, `api/index.ts`): her brain, the safety check's one percentage and the record all read it. `startAiCall` (`relay-store.ts`) marks `ai_started_at` and the pack's key and version (`ai_knowledge_key`, `ai_knowledge_version`) and records `ai_agent.started`, in one transaction - only for an automated call whose `twilio_call_sid` is the one connecting, not yet hers, not ended and with no result. One UPDATE decides, so two connections for one call cannot both start it.
- **One message at a time**, in the order they came; turns are written on their own line of writes, in order, and nothing on the call waits for them. A turn the database refuses is logged (`ai_relay.turn_not_saved`) and the call goes on.
- **The text questions stop once the lead has talked to her:** anything said or pressed to her counts as answering the call - `STATE-MACHINE.md`, rule 2d - but not when the voicemail message took her call.

#### Voicemail while she talks

- **The beep decides** (`AUTO-CALLS.md`, "Voicemail"): what the lead said to her counts as an answer and a key pressed to her as a key, read from her turns (`call_ai_turns`, `KEY_TURN_PREFIX`).
- **Her ending actions wait for the verdict:** a goodbye (`end_call`, the relay's own included), the link and a call back. Her last line is said and her choice kept at once - a lead who hangs up in the wait still gets the link, as the action URL reads it - but `end` is sent and her part recorded only once Twilio's verdict is in (`calls.answered_by`, asked every half second - `verdictState`), or after 15 seconds without one (`VERDICT_WAIT_MS`). Twilio decides a person a few seconds in, so a person seldom waits; a machine's verdict comes when its greeting ends. A call to us has no verdict - detection runs only on calls we place - so nothing waits on one (F09).
- **The beep in the wait:** the voicemail message has taken the call. She ends nothing, records nothing, and a note says why; the session's end Twilio may still post is ignored (`auto_call.after_takeover`).
- **A transfer and a stop do not wait:** a transfer to a machine is stopped by its beep, and a stop is honoured at once. A fallback does not wait either.
- **A hang-up while she talks:** `/auto/ai-after` with `completed`; the relay closes with the socket (`ai_relay.closed`, `ended` false).
- **Logged:** `ai_relay.verdict_wait` - how long it waited (`waitedMs`), and what came: `in`, `taken` or `none`.

#### When the line drops

Her call runs over a WebSocket between Twilio and our api, and a deploy restarts the api, which cuts that line. Twilio tries to reconnect (`applicationReconnect`; its side is `AI-RELAY.md`, "How a session ends"), and the relay picks the call back up:

- **Picking the call back up** (`relay.ts`): a `setup` that says `reconnect` asks `resumeAiCall` (`relay-store.ts`) for the call - the same Twilio call, hers, not over - with its row locked, the pack she took it with (`ai_knowledge_key`), every turn kept so far, and `ai_agent.reconnected` (`callId`, `attempt`, `ended`) recorded, in one transaction. She goes on with that pack, whatever its bucket names by then (B40); a call the code before B36 started saved no key, and takes its bucket's. That pack gone from the build - a deploy removing it mid-call - closes the session (`ai_relay.no_pack`). The version is the build's: a deploy mid-call goes on with the new one, the call keeping the version it started with. `earlierConversation` (`resume.ts`, pure) rebuilds the history from the turns - her greeting left out, the lead's words with who is there now, her lines, "One moment..." and keys left out, a reply talked over cut to what was heard - and her brain starts from the last record kept (`AI-BRAIN.md`, "Picking a call back up"). No greeting again; the three minutes count from when she took the call; what the lead said after her last reply is answered at once. A `system` turn marks the place.
- **Her action already chosen** - an `action` turn kept - is carried out: `end` sent again with it, `ai_ended_with` recorded once; OpenAI is not asked.
- **A call she never took** - the line dropped before her first connection got that far: she takes it from her greeting. A reconnect for a call that is over, or for another Twilio call, is refused (1008), and so is a first `setup` for a call already hers.
- **One line per call:** a reconnect while this api still holds the old line - the network dropped, not the api - cuts that one first and waits for its turns to be written. A reconnect naming another Twilio call never cuts one.
- **Stopping the api** (`api/index.ts`, on Docker's SIGTERM, which reaches node through `npm run api`): no new connections, then each call's line closed with 1012, "Service Restart", once its turns are written (`Relay.stop`, two seconds at most); a relay connection that arrives meanwhile gets 503, which Twilio tries again. What the lead says as the line closes is kept, and answered after the reconnect. Then the requests under way finish, two seconds at most. Logged `api.stopping`, with how many calls were with her (`seriCalls`).
- **Caddy waits for the api** (`caddy/Caddyfile`, `lb_try_duration 10s`): recreating the api took it down 3.3-3.4 seconds locally, and Twilio's three tries can all fail within two seconds if each is answered 502 at once. Held at Caddy, a try waits up to its 3 seconds for the api, so the three cover about ten seconds. It holds every request to `/api` the same way - Twilio's webhooks during a deploy too; a request the api was already answering when it stopped is not tried again.

### 3. Her five actions

#### How a call goes

Twilio says her greeting ("Hi, is this John?"); then she says who she is and the offer - her bucket's, from its pack: antibiotics' is up to 25% off the first order - and asks whether they're interested. From there the policy decides each reply ([AI-BRAIN.md](AI-BRAIN.md), "Rules"): a yes gets a person now if someone can take the call, else a call back at a time they pick; a no gets why, asked once, and two clear no's a polite goodbye; a question gets the approved answer, then back to the offer; a question she has no answer for, a medical question or an upset caller gets the specialists - a person now, or a call back; "stop calling me" is an opt-out every time; the wrong person only when they say it plainly. She never says "I don't know".

**On a call to us nobody could take** (F14, `MISSED-CALLS.md`) she answers for a busy
team, and the greeting asks the first question - the name we hold checked, or asked,
or from a hidden number the number (F24):

> Thanks for calling eDrugstore, this is Seri. Everyone's busy right now, so I'll take a few details for a call back. Am I speaking with Ana?

After a transfer nobody took, her comeback: "Sorry, nobody could pick up just now -
I'll take a few details so someone can call you back." and the same question. On a
call we placed whose yes nobody took - a list customer's 1 (F22) - she opens the same
way, never "Thanks for calling": they did not call us (F31); the name we hold is
still checked. Both are `greetingFor` (`backend/src/ai/instructions.ts`), with the call's pack's brand,
for the TwiML (`seriGreeting`) and the relay alike. Then she takes only what is
missing - the name, an email when we hold none, read back with the part before the
@ spelled - by the code, exactly as kept (F32) - and when to call back - never the offer, and books the call back
([AI-BRAIN.md](AI-BRAIN.md), "On a call to us - the intake").

**Her next-day call** (F27, `AUTO-CALLS.md`, "The next-day call"): her first line is
made by the code - "Hi Ana, this is Seri from eDrugstore. We see you called us
yesterday. Can I connect you to an agent?" - the day, never the time. A yes is the
transfer (nobody takes it: she comes back for a time, F23 - a list customer's too); a
no, a call back offered, then a goodbye; a question answered from the pack; a stop a
stop. Booked, its note reads "Called us; we called back - wants a call back."

**Her own call's yes nobody took** (F23, `AUTO-CALL-TRANSFER.md`, "Nobody took her
yes: Seri comes back"): she comes back on the line, once, and books a time.

**A list customer's 1 nobody took** (F22, `CALL-LISTS.md`) goes to her too, on the
robot's own call, in `intake`: the call marked hers, her end at `/auto/ai-after`;
a time she books ends the robot's tries.

**An agent comes free while she talks** (F21): she offers, once, to put them
through. A yes is rung through the claim - the lead's own agent alone if free, else
everyone free - and whoever accepts takes the call, saved answered, `transferred`
(`/incoming/seri-back`, `AUTO-CALL-TRANSFER.md`, "From Seri on a call to us"). Nobody
takes it: she comes back on the call, once ("Sorry, nobody could pick up just now -
I'll take a few details so someone can call you back."), and carries on; a second
ring nobody takes is a goodbye and a callback due now.

#### Who is there - told to Seri on every turn

Before each reply the server works out who could take the call now (`whoIsThere`, `relay-store.ts`), with the same rules the transfer and the hold line use - so what she is told is what the transfer will find:

| The server sees | Seri |
|---|---|
| **Someone free** (`FREE_SQL`) | Offers a person now → `transfer_to_agent` → the lead's own agent first, then everyone free (`AUTO-CALL-TRANSFER.md`, "The transfer") |
| **Nobody free, but someone coming** - on a call, writing its note, or another robot call's transfer ringing | `transfer_to_agent` all the same → the hold line (`AUTO-CALL-TRANSFER.md`, "The hold line") |
| **Nobody at all** | No transfer: she says everyone is busy and asks when would suit → `book_callback`, in place of the busy line |

If it changes between her words and the transfer, the transfer's own rules decide: the hold line, or the busy line and **Wants a call** in the queue (`QUEUE.md`, "The order"). Her own transfer counts as ringing for another call's "yes" until it is taken, held or missed (`TRANSFER_RINGING_SQL`, `db/presence.ts`; `AUTO-CALL-TRANSFER.md`, "Who is free").

#### A detail she keeps - not an ending

On a call to us (F12) she keeps each detail the moment she hears it - a name, an
email, from a hidden number a number - while the call goes on: her brain yields it
before a word of the reply (`detail`, `toDetail` in `backend/src/ai/actions.ts` - only
those four fields, never medical or payment details, 1 to 200 characters), the
conversation keeps it and goes on, and the relay writes it (`saveHeard`) to
`call_details_heard` - add-only, as heard, with whether she read it back and they
confirmed it. It is no action and no turn: her recorded ending never meets it.

In the same transaction it fills what we hold (F15, `core/heard-details.ts`), each
fill recorded by Seri - `by: 'seri'`, the call, no person:

- **A lead's empty field** - first name, last name, email (`fillLeadFromHeard`,
  `db/lead-detail.ts`; `lead.details_saved`). Never a field that holds a value: a
  different one stays in what she heard, for the agent.
- **A list customer's email**, when it differs from the newest they have given - a
  new version of their details (`saveHeardEmail`, `db/list-customers.ts`;
  `CALL-LISTS.md`, "The customer's page"). Their name stays in what she heard.
- **An email only once read back and confirmed**; a name, never read back, as heard.
- **Only the person we hold:** once the first name heard on the call is not the one
  we hold ("No, this is her husband, Mark"), nothing more fills.
- **Only what an agent could have typed** (`checkLeadDetails`): a name up to 100
  characters, an email of the usual shape. A number heard fills nothing (F24's).

#### The five actions

She ends every call with exactly one. She says her last line herself, in her voice; the relay ends the session with the action as `handoffData`, and Twilio posts to `/auto/ai-after`, which carries it out and says nothing more of its own - only the recording notice before a transfer, and the hold or busy line when the transfer reaches them.

| Action | When | Her last line | What `/auto/ai-after` does | `script_result` |
|---|---|---|---|---|
| `transfer_to_agent` | Wants to order now, or wants a person - and someone is free or coming | "Great, connecting you now." | The recording notice, then the transfer: own agent first, then everyone free, then the hold line or the busy line | `transferred` / `transfer_missed` |
| `book_callback` | Wants a call later, or nobody is there | The time in the lead's own zone, and goodbye | Saves the call back (section 4), hangs up | `callback_booked` |
| `send_link` | Wants to look for themselves | The link is on its way, and goodbye | Texts the link, hangs up | `link_sent` |
| `opt_out` | Asks not to be called | The bucket's stop line ("Okay, we will not call you again...") | Blocks the number, hangs up | `opted_out` |
| `end_call` | Not interested, wrong person, an emergency, done | Goodbye | Hangs up; her reason - `not_interested`, `wrong_person`, `emergency`, `other` - kept with the action | `not_interested` |

- **The relay's own endings:** `end_call` with a reason she is never offered - `no_response`, the lead silent after "are you still there?", and `time_limit`, the three minutes and the 20 seconds after them run out (`RELAY_END_REASONS`, section 6).
- **Not hers:** `fallback`, when she fails, with why - `model_failed`, `model_slow`, `socket_error` or `relay_failed` from the relay; at the action URL `twilio_failed` (Twilio's side failed before the relay recorded anything), or `no_handoff`, `unreadable_handoff`, `unknown_action` when `HandoffData` cannot be read.
- She has no action for payment, medical details or prescriptions, so she cannot take them. Personal details only on a call to us, and only what the pack's rule names - a name, an email, when to call back, from a hidden number a number - kept as heard (above); never a date of birth, an address or a card (`personal_info`).

#### The handoff

`backend/src/ai/actions.ts` defines the five once, for the relay and the page that carries them out:

- **The JSON** - `{"action":"book_callback","at":"<instant>","timeZone":"America/New_York","reason":"..."}`; `end_call` carries its `reason`. `handoffData` writes it; `fromHandoff` reads Twilio's `HandoffData` back keeping only what it knows - anything missing, unreadable or unknown is a `fallback`, never an error.
- **The guard** - `toHandoff` checks the brain's action against this turn's view of the call before it is taken. Refused: any action but a stop when her reply asked a question anywhere in it (`awaitLead`); a transfer with nobody there; a call back outside the hours, past, under 15 minutes or over 14 days ahead - with what to offer instead - or for a time not named in the newest of her replies the lead has answered that named a time of day - the time she last said back, however many details were taken after it (`namesClock`, `saysClock`, `NOT_AGREED`; F36); `end_call` without a known reason.
- **The last line** - `lineToAdd`: when she took the action with no words, the action's own line in her voice (`lastLine` - a call back's says the time as booked); an opt-out in words that lack the stop line gets the stop line after them.

#### After her part: `/auto/ai-after`

`POST /api/webhooks/twilio/auto/ai-after?call=<row>`, the `action` of every call's `<Connect>`. Like every `/auto/*` webhook it is signed by Twilio, kept in `webhook_events`, and 404 while automated calls are off. What follows her part is one pure rule, `afterSeri` (`backend/src/ai/after.ts`); the route carries it out with the robot call's own code (`planYes`, `yesTwiml`).

| Twilio says | The action carried out |
|---|---|
| `ended` - we ended the session | Hers, from `HandoffData` (`fromHandoff`) |
| `failed` - Twilio's side, or our socket, failed | What the relay had recorded she ended with, if anything; otherwise `fallback`, recorded here as `twilio_failed` so the robot counts it |
| `completed` - the lead hung up | What the relay had recorded (`recordedHandoff`, her last `action` turn) - Twilio sends none. Nothing recorded: nothing is done, and the call's end saves `hung_up` |

On `ended` and `failed` her action is also passed to `endAiCall`: recorded once, by whichever comes first, so a record the relay could not write is not lost.

| Her action | The lead on the line | The lead gone |
|---|---|---|
| `transfer_to_agent` | The recording notice on recorded calls, then the transfer: the lead's own agent alone first, everyone free, the hold line, or the busy line and `transfer_missed`. The ring reads "Transfer · said yes" (`transferContext`) | Nobody rung; `hung_up` |
| `book_callback` | `callback_booked` and the call back saved together, hang up | The same |
| `send_link` | `link_sent`, hang up, the link texted once Twilio has its answer - only by the request that saved the result | The same |
| `opt_out` | `opted_out`, the number blocked (`call_opt_out`) and the lead's open text conversation ended; hang up | The same - a stop said just before hanging up still blocks |
| `end_call` | `not_interested` whatever her reason, except the relay's `no_response`, which is `no_response`; hang up | `not_interested`; `no_response` becomes `hung_up` |
| `fallback` | "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!" in the bucket's voice (`NO_SCRIPT_GOODBYE`), the call ends, and a call back is booked in the same transaction as the result `callback_booked` - due now, open to everyone, its note "Seri's call dropped - call them back." (`DROPPED_CALLBACK_NOTE`) - so the lead is first in the queue (`CALLBACKS.md`, "Seri's call backs"); logged `auto_call.callback_booked`, `because: 'seri_failed'` (B51, B54) | Nothing; `hung_up` |

- **The result is saved once** - `keepCallResult` (`backend/src/db/auto-calls.ts`), one transaction: the call locked, the result written only if it has none, and a stop's block. A request Twilio sends twice saves and texts nothing the second time.
- **After the voicemail message has taken the call:** nothing is done, `auto_call.after_takeover`, as `/auto/after` does.
- **Logged:** `auto_call.ai_after` - the status, the action, `hungUp`, Twilio's `errorCode` on a failure, `why` for a fallback; then the transfer's own lines. Anything failing: `auto_call.ai_after_failed`, and the call ends quietly.

### 4. Calls back at a time the lead picks

| Step | What happens |
|---|---|
| She books it | A time the lead picked, said back and agreed, and a one-line reason ("Wants to order antibiotics") |
| Whose it is | The lead's own agent, if an active one holds the lead; otherwise **open to everyone** |

**Her two rules when booking:**

1. **Agent hours only:** the robot's own calling hours (the `auto_call_*` settings, read by `readCallHours` - `AUTO-CALLS.md`, "When a lead is called"), weekdays 11 AM to 5 PM Arizona time. "8 PM tonight" gets why, and the next opening.
2. **The lead's time zone:** from the area code, and said back out loud - "So that's Thursday at 3 PM your time?" Agents see it in Arizona time; Arizona keeps no daylight saving, so 3 PM in New York is 1 PM there in winter and 12 PM in summer.

**The time rules** - `backend/src/ai/callback-time.ts`, pure:

- `leadTimeZone` maps 353 area codes to a zone - a code across two zones takes the one most of its people are in. An unknown one gives Arizona's zone and `known: false`, and every time on that call is said as Arizona time - "tomorrow at 2 PM Arizona time" (`FALLBACK_ZONE_SAID`) - so the lead hears the zone and can say another time.
- `checkCallbackTime` accepts a time inside the hours, at least 15 minutes and at most 14 days ahead (`MIN_AHEAD_MINUTES`, `MAX_AHEAD_DAYS`). Refused, it says why - `past`, `too_soon`, `too_far`, `outside_hours` - and offers what a salesperson would: a weekend keeps the time on the lead's clock (Saturday at 3 is Monday at 3), a time outside the hours becomes the next opening (8 PM is tomorrow at 11 Arizona time), past or too soon the first quarter hour far enough ahead, too far the same time on the last day in reach.
- `atLocalTime` reads a wall clock ("2026-11-12T15:00") in a zone; `spokenTime` says it back - "tomorrow at 1 PM your time", "Monday at 3 PM your time", the date from a week on; `saysClock` finds it in her words - "3 PM", "3:00 p.m.", "3pm", "noon", and in words, "twelve PM", "three thirty PM"; the minutes said unless on the hour; a number that only ends in the hour, "thirteen", is not it. `namesClock` finds any time of day in them, as `saysClock` reads one - which of her replies said the time back (F36).
- Holidays are not known, as they are not to the robot's own hours.

**Booking it** - with her result, once, open to everyone or the lead's own agent's, and how it shows and who takes it - is `CALLBACKS.md`, "Seri's call backs"; when it is due, the lead is at the top of the queue (`QUEUE.md`, "The order").

### 5. What Seri knows

A pack per bucket, four JSON files in `backend/src/ai/knowledge/<key>/` - the approved answers and rules, the products she may name, the sales playbook, and the campaign: the brand, the offer and her introduction (B37) - every pack loaded and checked when the api starts; a broken one stops it starting, whether or not she is on, and so does a bucket naming a pack that is not compiled in (B36). Antibiotics' is the only one compiled in. Each call gets its bucket's (B40) - a lead's automated call's conversation's, a list customer's call's list's, a call to us its lead's newest conversation's (`callBucketIdSql`, F09): the relay is handed every pack and takes the one the call's bucket names; a bucket with none is not called, and a call that finds none gets the goodbye (section 2). Speak, understand, safety and the policy read the campaign from the pack (B38, B39), and the api refuses to start on a pack missing an id the code names (`REQUIRED_IDS`). What each holds, which parts a call reads, the versions and where the words came from: [AI-KNOWLEDGE.md](AI-KNOWLEDGE.md).

### 6. Limits and backups

| Situation | What happens |
|---|---|
| The call reaches **3 minutes** | With her next reply she wraps up - one closing offer, then an ending. 20 seconds after the three minutes the relay ends the call itself: `end_call`, `time_limit` |
| The lead silent **6 seconds** after she stops talking | "Hello, are you still there?" Silent 6 seconds more: "Sorry I missed you, have a great day." and `end_call`, `no_response` |
| OpenAI gives no first word in **4 seconds** | "One moment..."; still nothing 4 seconds later: `fallback`, `model_slow` - a goodbye and a call back due now (section 3) |
| OpenAI errors, or the socket or the relay fails | `fallback` - `model_failed`, `socket_error`, `relay_failed` - a goodbye and a call back due now (section 3) |
| The line drops - the api restarting, the network | Twilio reconnects and the call is picked back up (section 2, "When the line drops"); a fallback only when that fails |
| **OpenAI down before calling** | The robot places no lead's call in the buckets whose calls go to her - every bucket it calls (below, B41, B54); call lists take the room (`CALL-LISTS.md`). Each conversation gets one robot call, so a lead's is never spent on a broken Seri |
| A bucket's last **3 calls** of hers all fell back | That bucket's calls pause 15 minutes, as when Twilio refuses a call (`REFUSED_PAUSE_MINUTES`); every other bucket's go on (B41) |
| A sentence holds a price, medical advice, a diagnosis or an offer we don't make | It is replaced before it is said (below) |
| Someone else connects to the relay | Refused before any WebSocket opens (`AI-RELAY.md`, "Who may connect") |

- **The clocks** start when `setup` has started her on the call - when Twilio starts her greeting - and all stop the moment her part ends or the socket closes. They run on `timers`, the real clock or one moved by hand in the tests (`fake-clock.ts`); the limits are one constant, `LIMITS`.
- **Silence** needs Twilio's speaker events. It counts only while nobody is talking and she is not answering: from `agentSpeaking` off, from her reply's end if Twilio's off came first, and again from a key. `clientSpeaking` with no words after it - a noise, an "mm" Twilio drops - only holds it, and holds it 4 seconds at most (`noWordsMs`); how long a silence was held is logged with it (`ai_relay.still_there`, `heldMs`). "Are you still there?" is said in her voice, kept as hers and put in the history, so the brain knows she asked; the second 6 seconds count from the end of that line. Anything from the lead - words or a key - puts it right: two silences in a row are needed again.
- **Three minutes:** a marker goes in the history with her next reply, once (`WRAP_UP_NOTE`) - not at the mark itself, when the lead may be about to answer her. The brain reads it and makes the closing offer (`AI-BRAIN.md`, "Rules"); it is never said and never sent to OpenAI. 20 seconds on, if she has not ended the call, a reply she has started is said whole - OpenAI has 10 seconds more at most to finish it (`lastReplyMs`) - then "Thanks so much for your time today. Have a great day!" and `end_call`, `time_limit`; the lead saying more by then gets the goodbye, not a reply.
- **OpenAI slow** is counted from the start of each reply - a refused action's second try has its own. "One moment..." opens her reply, so what she says next follows it; it is kept as her turn with how long it took, but not put in the history, or she would start saying it herself. At 8 seconds the request is stopped, her utterance closed, and the call falls back.
- **Failing:** OpenAI erroring before or during her reply - what she had said is closed first; our socket failing - her part recorded as a fallback, though Twilio no longer hears the `end` and posts `failed`; the relay failing once she is on the call - the session ends with the fallback rather than a dropped socket. Before `setup` has started her there is nothing to end: the socket is closed, and Twilio posts `failed`. The call closing while she thinks - a hang-up, the beep - is not a failure.
- **What is recorded:** every fallback is `calls.ai_ended_with = 'fallback'` and `ai_agent.ended` with `why`. A session that closes with no end of ours is the action URL's to record - Twilio's failure as `twilio_failed`; a hang-up leaves `ai_ended_with` null. `ai_relay.closed` says whether her part had ended.
- **The logs never quote OpenAI's error:** it can hold part of the key ("Incorrect API key provided: sk-abcd*****wxyz"). Only its status and code - `OpenAI 401 invalid_api_key`, `OpenAI timed out` (`plainError`, `openai.ts`).

**The sentence check** - `checkSentence`, `backend/src/ai/safety.ts`, on every sentence before Twilio speaks it. Five reasons: `price` (`$`, "dollars", "USD", "euros", `€`, `£`, an amount with cents, "costs" with a number - not "pounds", a weight as often as money); `advice` ("you should take", "dosage", side effects, how often, interactions); `diagnosis` ("sounds like you have"); `discount` (half off, or made-up urgency such as "today only" - any offer but the call's pack's "up to" its percentage, antibiotics' 25%, in figures or words, B39); and `cant_answer` ("I don't know", "I can't provide that", "I don't have that information"). The words around a risky word decide, so "I can take you off our list" and "an overdose" pass. A sentence that fails is replaced by the specialist line for who is there (`specialistLine`): "That's a great question for one of our specialists. Would you like me to connect you?" - or, with nobody to take a call, "... Everyone on our team is busy right now - when would be a good time for one of them to call you back?", never "connect you". What it found is kept with the call's turns, never logged. Every line said by code and every line of the knowledge files passes unchanged (`safety.test.ts`).

**The check before calling** - `backend/src/ai/health.ts` (`seriReadiness`), asked by the robot's dialler (`worker/auto-calls.ts`) inside the hours and only when it has room to place calls, so it never asks OpenAI to place nothing - **per bucket since B41**, for each bucket the robot may place a call of hers for: a knowledge pack and her key, whatever its calls switch, as her next-day calls go either way (`seriBucketIds`, F48). A bucket that fails is **held back** - none of its leads is called that look (`leadsToCall`'s `held`) - and every other bucket of hers still ready is called; a bucket she is off for is not called at all (B54):

- **Its last three calls of hers did not all fall back** (`fallbackStreak`, the bucket's - every call of hers in it, a call to us and a list customer's among them, each by `callBucketIdSql`, F09): three whose part ended, all `fallback`, the latest started within 15 minutes - and that bucket is held back, OpenAI not asked for it meanwhile; logged once, `ai_agent.fallbacks_paused`, with its `bucketId`. After the pause its next call tells: another fallback pauses again, anything else ends the streak. A call the lead hung up on before she ended it has no `ai_ended_with`, and neither breaks nor adds to the streak. Fallbacks in different buckets make no streak: a pack that sends her wrong in one bucket holds back that bucket alone.
- **OpenAI answers** - asked once, for her buckets not already paused: a one-word request to each of her two models, together (`openAiProbe`): speak's with 1 token, understand's with 16, as its reasoning needs a few. 5 seconds at most, no retries; its answer, up or down, kept 60 seconds (`cachedProbe`). Down - an error, a refused key, no answer - and every one of them is held back that look, as OpenAI is the same for all; logged once per bucket, `ai_agent.openai_down`, with its `bucketId` and OpenAI's status and code.
- **A hold ends** when she is next asked and the bucket is ready, or no longer hers - logged `auto_call.dialling_again` with the `bucketId` and what had held it. A look with no room does not ask about her, so it leaves a hold standing rather than ending it.
- **Off** - no bucket with a pack, or no key: none of this is asked, and she calls nobody - call lists still are. No bucket with its calls on and a pack (`auto_call.no_caller`; every bucket's calls off is `auto_call.calls_off`): no lead is called, but her next-day calls still go, and this is asked for them (F48).

**Before a call to us** (F11) the api asks whether she can take it for its bucket -
`seriCanTake` (`backend/src/ai/health.ts`): automated calls on, a pack for the bucket
this build holds - never its Calls switch (F47) - her key, her fallback streak not holding the
bucket back, and OpenAI up by the last answer of a probe the api asks in the
background when a call needs it and that answer is over a minute old (`backgroundProbe`) - never waited on, so a caller never
hears a pause for it; up until the first answer comes. `startIncomingCall` asks it
with nobody to ring (F19, `INCOMING-CALLS.md`, "A missed call"), inside the
transaction that decides the call: yes, and the call goes to her at once - her
TwiML in `intake`, her end at `/incoming/seri-after` (F18); no, the caller hears
today's line.

### 7. Switches and rollout

| | Where | What |
|---|---|---|
| `OPENAI_API_KEY` | The server's `.env` (and a laptop's), passed to the api and the worker by `docker-compose.yml` (`config.openai.apiKey`) | Never in the repo. **Without it nobody is called, whatever the switch says** (`ENVIRONMENT.md`) |
| **The Calls switch** | One per bucket, `buckets.calls_on` (B34) - the only switch for her calls to its leads since B58: her own, `buckets.ai_agent_on` (B35; before it one `settings.ai_agent` row, which migration 039 copied to antibiotics), was joined into it by migration 044 - changed by `npm run bucket -- calls <bucket key> on` or `off` on the server, or by a superadmin's toggle on Admin > Configuration's Calls tab | On: she calls the bucket's leads, if it has a knowledge pack and her key is set. Off: none of its leads is called - a call to us (F47) and her next-day call (F48) are hers all the same. **Read on every call**, the call's own bucket's, so it changes without a restart, and switching off cuts off no live call |

- **One switch, not two** (B58; Jeel, 2026-12-06). Since B54 every call is hers, so a bucket's calls on with her off called nobody, and her on with its calls off called nobody: two switches for one thing, both needed. 044 joined them - a bucket's calls stay on only where both were on, so nothing off is switched on (antibiotics on production: both on, so on); each bucket's two switches as they stood are kept in the activity log, `bucket.switches_joined`, before her column goes; `calls_since`, the switch-on time new leads are ordered by (T27), is left as it was. The code still running while 044 deployed read neither column of hers: it read `settings.ai_agent`, kept until 045 (B13) deleted it.
- **Changed only by the command or the toggle**, never by hand: production's database is changed only by migrations and by the app itself. The exact commands are `DEPLOY.md`'s.
- **A switch per bucket** (B34, B35; `BUCKETS.md`, "Seri with several buckets"): a new bucket's calls are switched on only once her answers for it have passed testing - its pack, its tests and the order of its switches are `ADD-A-BUCKET.md`'s - and a call of hers goes out only when its own bucket's calls are on - the bucket of the conversation it is for (a call to us is hers whatever, F47, and so is her next-day call, F48). Every bucket starts off. Where it is read: the answered call (`seriGreeting`, `ai/answer.ts`, through `callCallsOnSql`), which buckets the dialler calls (`callableBucketSql`, `db/auto-dial.ts` - calls on, a pack, and her reachable: `SERI_CALLS_BUCKET_SQL`), and the check under the lead's lock as a call is placed (`startAutomatedCall`: `bucket_off` with its calls off, `no_caller` with no pack or no key). The dialler asks whether any bucket's calls are hers (`readSeriCallsAnywhere`: calls on with a pack, and the key) for its leads' calls, and whether she takes calls anywhere (`readSeriTakesAnywhere`: a pack, and the key) for her next-day calls (F48).
- **What the switch stops** (F47, F48): her own calls to its leads only. Her next-day call to whoever hung up on her goes whatever it says - it waits for someone with Taking calls on (F48). A call that comes to her with nobody to take it - a call to us, a ring run out, a list customer's 1, her comeback after a transfer nobody took - is hers whatever any bucket's switch says (`seriCanTake`, `ai/health.ts`: automated calls on, a pack, her key, her fallback streak, OpenAI up). To stop that too: `AUTO_CALLS` off, or her key taken out (`DEPLOY.md`).
- **The toggle** - On or Off on the Calls card of the Calls tab (B57), superadmin only, confirmed first - lets her calls to its leads be stopped from any browser, by someone who cannot reach the server. It switches the bucket the page shows - the one picked at the top of the page (B31). `POST /api/admin/config/buckets/:key/calls` (`api/admin/config.ts`), through the same `switchCalls` as the command. Her own route, `/buckets/:key/ai-agent`, is gone (B58). The card says what follows: its leads called, by Seri; none while its calls are off, or on without the key or a pack; or none at all with automated calls off (`ADMIN.md`).
- **Each change is recorded** - `bucket.switched`, `which: 'calls'`, in the activity log, with the bucket (`bucketId`), what it was and what it became, in the same transaction as the change, with `via: 'command'` or `via: 'website'` and the superadmin as the actor (`AUDIT.md`); logged `bucket.switched`. Switching to what it already is changes nothing and records nothing; two at once take turns, the bucket's row locked. `ai_agent.switched`, her own switch's record, is no longer written; its rows are kept.
- **`on` is refused without `OPENAI_API_KEY`, or for a bucket with no knowledge pack** (`AI-KNOWLEDGE.md`) - she would take none of its calls - by the command and the toggle alike (`callsRefusal`, `core/bucket-args.ts`; `409 no_key`, `409 no_pack` on the website), and nothing is written; off always works; an unknown bucket is `404`. **On without a key counts as off** - the key taken out of `.env` after switching on, say: nobody is called, and the first such time logs `ai_agent.no_key` once.
- **Not a reason to refuse to start**, unlike a half-set Twilio group (`api/startup-checks.ts`): the switch changes while the api runs, so a start-up check would catch it only at the next restart - and would take down the queue, the texts and every screen for something that only stops the calls.
- **Packages:** `openai` 6.x and `ws` 8, with `@types/ws`. `openai` 7 needs Node 22, and the app runs Node 20 (`node:20-alpine`), so it stays on 6 until Node is upgraded - a change of its own.
- **The Twilio account** must have completed ConversationRelay's onboarding, accepting Twilio's AI features addendum, or every `<ConversationRelay>` call fails (`TWILIO-SETUP.md`).

**Rollout:** built and tested on the dev number, (480) 530-8582; deployed with her off, so calls work as before; then switched on, and every call goes to her - no partial share, no comparison report. Outside production the robot rings only `AUTO_CALL_TEST_NUMBERS`, so she can reach only our own phones while testing. How calls went is analysed by hand when wanted: every turn is in the database.

## Rules

1. **Every call she takes ends with exactly one of her five actions**, or a fallback - a goodbye and a call back due now - never with nothing.
2. **A stop is honoured at once**, without OpenAI, whatever she is saying: the bucket's stop words or key 9 end the call as an opt-out.
3. **Every sentence is checked before it is said.**
4. **No transfer, and no offer of a person, with nobody there** to take the call.
5. **A call back is booked only inside the agent hours**, 15 minutes to 14 days ahead, and only for a time she said back and the lead agreed.
6. **No action after a question in the same reply**, except a stop: the lead answers first.
7. **A goodbye, the link or a call back waits for Twilio's verdict**, up to 15 seconds, so a voicemail still gets its message; a transfer and a stop do not wait. On a call to us nothing waits: there is no verdict.
8. **With her off for a bucket, or no key, none of its leads is called**, and OpenAI is never asked for it; a call answered after she went off gets the goodbye and a call back due now (B54).
9. **The robot places no lead's call in a bucket of hers** while OpenAI does not answer, or for 15 minutes after that bucket's last three calls of hers all fell back - and every other bucket's go on (B41).
10. **Her words are never in the logs** - only in `call_ai_turns`; OpenAI's errors only as status and code.
11. **No payment, medical details or prescriptions:** she has no action for them. On her own calls no personal details; on a call to us only a name, an email, when to call back and from a hidden number a number (the pack's rule, `AI-KNOWLEDGE.md`).
12. **All AI code lives in `backend/src/ai/`**, apart from the hooks listed under "Code".

## Data

Following `AUDIT.md`: nothing is lost, everything add-only. The columns and their constraints are `SCHEMA.md`'s (migrations 022 to 024 and 037; her switch, each bucket's `calls_on`, 034, 039 and 044).

| Where | What |
|---|---|
| `calls.ai_started_at`, `calls.ai_knowledge_key`, `calls.ai_knowledge_version` | When she took the call, and which pack and version of her knowledge (the key since B36) - written together, only on an automated call |
| `calls.ai_ended_with` | How her part ended: one of the five actions, or `fallback`; null when the lead hung up first. A call that fell back is saved `callback_booked`, as one she booked, so this is the only record that she failed - the robot counts it. Written by the relay when she acts - a goodbye, the link or a call back only once Twilio's verdict is in, and not at all when the voicemail message took the call - and for every fallback it decides; by the action URL too, whichever comes first |
| `calls.script_result` | How her call ended (section 3) - named for the robot's script, which wrote it until B54 |
| `call_ai_turns` | One add-only row per turn: the call, who (`lead`, `seri`, `action`, `system`), the text, when, and `latency_ms` on hers; `data` only on the brain's record of a reply (`AI-BRAIN.md`, "Data") |
| `callbacks` | Her bookings: `reason = 'ai_booked'` - the only kind that may have no agent - with `booked_by_call_id` and her `note`, one per call |
| `buckets.calls_on` | The bucket's Calls switch (B34), hers too since B58 - section 7. Her own, `buckets.ai_agent_on` (B35, migration 039: every bucket off, antibiotics what `settings.ai_agent` said - on only when it said exactly `on`), was joined into it and dropped by 044, each bucket's two kept in the activity log (`bucket.switches_joined`) |
| `settings.ai_agent` | Her one switch until B35 (022 seeded it `off`). Kept, unread, for the code still running while 039-044 deployed, then deleted by 045 (B13) - every switch it saw is an `ai_agent.switched` row |

- **The activity log** (`AUDIT.md`): `bucket.switched`, `which: 'calls'`, her calls switched (`ai_agent.switched` until B58); `bucket.switches_joined`, once per bucket by 044; `ai_agent.started`, once per call; `ai_agent.ended`, with the action, `why` for a fallback and `reason` for `end_call`; `ai_agent.reconnected`, up to five per call; `callback.booked` with `via: 'seri'`; `callback.taken` when an agent picks the lead up (`CALLBACKS.md`).
- **The logs** (`LOGGING.md`): `ai_relay.*`, `ai_agent.*`, `ai_brain.turn`, `ai_policy.guard`, `auto_call.answered`, `auto_call.ai_after` - times, counts and outcomes, never her words or the lead's.
- **On screen:** under the robot call on the lead's timeline, a fold of its own, **Seri** - her conversation and how her part ended, for the agent who takes the transfer or the call back, so the lead does not repeat themselves (`TIMELINE.md`, "A call Seri took"). Her call back on the lead's page and in Admin > Leads' Call column (`CALLBACKS.md`, "Seri's call backs"); her switch on Admin > Configuration (`ADMIN.md`). Nothing else new on Admin.

## Code

| File | What it does |
|---|---|
| `backend/src/ai/settings.ts` | Whether a Calls switch that says on can be followed (`onWithKey`), whether any bucket's calls are hers - on, with a pack, and her key (`readSeriCallsAnywhere`) - whether she takes calls anywhere, the switch aside (`readSeriTakesAnywhere`, F48), and the buckets her health is asked for (`seriBucketIds`: a pack, whatever the switch). The switch itself is the bucket's (`switchCalls`, `db/buckets.ts`; its refusals `callsRefusal`, `core/bucket-args.ts`) |
| `backend/src/ai/answer.ts` | Whether an answered call goes to her, and her greeting (`seriGreeting`) |
| `backend/src/ai/relay.ts` | The WebSocket: who may connect, which call, every turn kept, picking a call back up, stopping |
| `backend/src/ai/relay-messages.ts` | What Twilio sends, read; what the relay sends; `RELAY_SETTINGS`; the notes kept as turns (`AI-RELAY.md`) |
| `backend/src/ai/relay-store.ts` | The relay's SQL: `startAiCall`, `resumeAiCall`, `saveTurn`, `whoIsThere`, `endAiCall`, `verdictState`, `recordedHandoff`; `whoHas`, whom a hidden caller's number is (F34) |
| `backend/src/ai/resume.ts` | The history rebuilt from the kept turns, pure |
| `backend/src/ai/conversation.ts` | One call's conversation: the stop check, sentences checked and sent, talked over, the action, the limits, the voicemail wait |
| `backend/src/ai/sentences.ts` | Her streamed words cut into sentences; `asks` |
| `backend/src/ai/tone.ts` | Her tones; her words without them (`AI-RELAY.md`, "The tones") |
| `backend/src/ai/safety.ts` | The sentence check and the specialist line |
| `backend/src/ai/actions.ts` | Her five actions: the handoff, the guard, the last lines |
| `backend/src/ai/after.ts` | What follows her part, pure (`afterSeri`); the goodbye and the call back's note when she fails or cannot take the call (`NO_SCRIPT_GOODBYE`, `DROPPED_CALLBACK_NOTE`, B51, B54) |
| `backend/src/ai/callback-time.ts` | When a call back may be booked, the lead's zone, how a time is said |
| `backend/src/ai/health.ts` | The check before the robot calls |
| `backend/src/ai/fake-clock.ts` | The clock the tests move by hand |
| `backend/src/ai/brain.ts`, `understand.ts`, `policy.ts`, `speak.ts`, `instructions.ts`, `openai.ts`, `model.ts`, `evals/` | Her brain - `AI-BRAIN.md` |
| `backend/src/ai/knowledge.ts`, `knowledge/` | What she knows - `AI-KNOWLEDGE.md` |

**The hooks outside `backend/src/ai/`:** `/auto/answer` and `/auto/ai-after` (`api/twilio-webhooks.ts`) and her TwiML (`seriTwiml`, `integrations/twilio.ts`); the relay and her brain wired in `api/index.ts`; the key in `api/deps.ts` and `config.ts`; the Calls toggle's route (`api/admin/config.ts`), the switch and its command (`db/buckets.ts`, `cli/bucket.ts`), and which buckets' calls are hers (`SERI_CALLS_BUCKET_SQL`, `db/buckets.ts`); the check before calling (`worker/index.ts`, `worker/auto-calls.ts`); her result and call backs (`db/auto-calls.ts`, `db/callbacks.ts`); the voicemail rule with her turns (`db/auto-calls.ts`); who is coming (`db/presence.ts`); the queue and claiming (`db/queue.ts`, `db/lead-state.ts`, `core/queue-tags.ts`, `db/claims.ts`); the timeline and a list customer's page (`db/timeline.ts`, `db/list-customers.ts`, her part by `db/seri-part.ts`); the stop check (`saysStop`, `core/answers.ts`); the activity actions (`core/activity.ts`); and on the frontend `SeriConversation.tsx`, the lead page's badge and the Calls card (`ConfigPage.tsx`).

## Tests

| What | Where |
|---|---|
| The switch: an on switch with and without the key, any bucket's calls hers - on with a pack, and the key - and which, asked for the one switch with no column of hers (B58) | `settings.test.ts` |
| Calls on refused without the key or a pack, by the command and the website alike, and what each says; off always allowed (B58) | `core/bucket-args.test.ts` |
| Migration 039 over 038's shape: antibiotics on only when `settings.ai_agent` said exactly `on` - off, a typo, no row: off - every other bucket off, the settings row kept; it stops with no antibiotics bucket, or a copy that did not land (B35); then 044 joining it into the Calls switch (B58) | `scripts/ai-switch-upgrade-check.ts` |
| Migration 044 over 043's shape: the four ways the two switches can stand, a bucket each - calls on only where both were, nothing off switched on; each bucket's two kept in the log, the system's; her column gone; `calls_since` and every other column as they were (B58) | `scripts/one-calls-switch-upgrade-check.ts` |
| Switching per bucket on a real Postgres: on, off, the record with its bucket, one bucket leaving the other, two at once, no such bucket, from the website (B35) | `scripts/activity-live-check.ts` |
| The dialler per bucket: a bucket called only with her on for it - an old robot script active or not - refused as it is placed with her off for it or not reachable (B35, B54) | `scripts/auto-dial-live-check.ts`, `scripts/auto-calls-live-check.ts` |
| The handoff both ways, every refusal, the last lines | `actions.test.ts` |
| Call-back times: zones, the hours, every refusal and what it offers, saying a time and finding it | `callback-time.test.ts` |
| The sentence check: every reason, the words around them, every line said by code and in the knowledge files passing | `safety.test.ts` |
| One call's conversation against a fake brain and a clock moved by hand: sentences, a replaced one, talked over, heard anyway, the lead saying more, the action and its refusals, the stop check, silence, the three minutes, slow and failing, the voicemail wait, the call closing | `conversation.test.ts` |
| The relay over a real WebSocket on a real server, a fake ConversationRelay sending A02's messages: setup, turns, each action, a stop, a failure, picked back up, one line per call, stopping; two packs in the relay and two calls at once in two buckets, each with its own pack - its record, her brain, the one percentage she may say - a bucket with no pack, a pack the build lacks, a call picked back up with the pack it started with (B40) | `relay.test.ts`, `relay-messages.test.ts`, `resume.test.ts` |
| What follows her part, every action with the lead on the line and gone; failing - a goodbye, its words no brand and no time, a call back with its note; the lead gone, nothing (B51, B54) | `after.test.ts` |
| The routes: `/auto/answer` on; off since the call was placed - the call's bucket's Calls switch, read with it (B35, B58) - without a key, the bucket with no pack or one the build lacks (B40): the goodbye and a call back due now, booked first (B54); the switch unreadable; `/auto/ai-after` for each action, the fallback from the relay, from Twilio and from unreadable data, a hang-up after a stop and after the link, the voicemail's takeover; `/auto/ai-after` failing - the goodbye in its voice, the call back due now with the result, Twilio's side failing, asked again, the voicemail message, no lines, the lead gone (B51) | `api/__tests__/auto-call-webhooks.test.ts` |
| Her TwiML word for word | `integrations/twilio.test.ts` |
| The check before calling: up, a refused key, the cache; per bucket - none of hers, all ready, three fallbacks in one holding it alone, all paused and OpenAI not asked, OpenAI down holding every one of hers, each for its own reason (B41) | `health.test.ts` |
| The look per bucket: one bucket held back and the others called, OpenAI down holding back only hers, all held, back up, never asked; each hold logged once when it starts and when it ends, a look with no room leaving it standing (B41) | `worker/auto-calls.test.ts` |
| The Calls toggle and its card: the bucket's switch, no key - on refused, off allowed - an unknown bucket, a bucket with no pack, her own route gone (404); the card with no key, no pack, off - none of its leads called - and the request naming the bucket (B35, B54, B58) | `api/__tests__/admin-screens.test.ts`, `frontend/src/pages/admin/ConfigSwitches.test.tsx`, `frontend/src/api/admin.test.ts` |
| Her conversation under the call | `frontend/src/components/SeriConversation.test.tsx` |
| On a real Postgres: starting once, two connections racing, each refusal, turns in order, picking back up, who is there, each call's bucket's pack and the key and version saved per call, two buckets with calls on in one - each call its own bucket's switch, both ways (B35, B58), the pack given back on a reconnect, a call in a bucket with no pack not hers (B40), her result once, the block once, her call backs, the fallback streak - a bucket's own, fallbacks spread over buckets no streak, the buckets whose calls go to her, three fallbacks in one holding it back and not another (B41) - the voicemail rule with her turns, the brain's record; failing - the call back open to everyone, due now, its note, the result and the fallback recorded, first in the queue, booked once (B51) | `scripts/ai-agent-live-check.ts`; also `queue-live-check`, `agent-sms-live-check` (rule 2d), `presence-live-check` (her transfer ringing), `activity-live-check`, `admin-live-check` |
| What she heard filling the record (F15): a lead's empty fields - an email once confirmed - each recorded by Seri; a field that holds a value left; someone else on the line filling nothing; a list customer's new email a version by Seri, the same one not, the file kept; the rule alone | `scripts/details-heard-live-check.ts`, `backend/src/core/heard-details.test.ts` |
| End to end, Twilio stubbed at its HTTP edge and OpenAI a local server: calls switched on with the command's own function (`switchCalls`); the robot placing nothing while OpenAI does not answer, then calling again; her calls through her real relay - a call back (booked, due, first in the queue, taken on pick-up, on My Callbacks), a transfer taken, the link texted once, a stop with no OpenAI asked, her call saving its bucket's pack - antibiotics' key and version (B40), the understand step failing - the goodbye and a call back due now, and the api stopped mid-call with the call picked up by a fresh relay | `npm run e2e` |
| Her brain - understand, decide, speak, and the test sets run against OpenAI, one pack a run: its own cases and the shared ones (B42) | `AI-BRAIN.md`, "Tests" |
| Every path on a real phone, on the dev number: A21's checklist, walked again as A34 on calls 113-140 - the three minutes left to the tests; the api restarted mid-call and the call picked back up, heard on call 92 | `ai-agent-tickets/A21-every-path-on-a-real-phone.md`, `ai-agent-tickets/A34-a21-walked-again.md` |

## Not done

- **Not in this phase:** a self-improving AI that learns why leads hang up or say no - a future phase; Seri answering a call nobody takes, at any hour - Phase 11 (`MISSED-CALLS.md`), built after it; languages other than English. Taking payment or medical details - never; personal details only the four on a call to us (F14).
- **Open:** "What is Medical Web?" (the caller ID's name) - until the client confirms it, she says only `medical_web`'s fallback, "We're calling on behalf of eDrugstore."
- **Watching her first real calls** on production - A22 (switched on 2026-12-02; no new leads are arriving for now). **A voicemail's menu** ("press 1") taken for a "yes" and put through, seen twice on production on the script - A23, after A22.
- **What is said over her and does not stop her** is held by Twilio until she stops, and then reaches her as an answer to the question she ended on - "okay" during the offer taken as interest (A21's calls 99, 100). It cannot be told from an answer said after her question; the harm is small - she asks why, offers once, and a lead who says "no, I said okay" is answered - so nothing was changed.
- **A lead who says "stop calling me" and hangs up at once**, before Twilio has passed the words to the relay: nothing blocks the number.
- **OpenAI stalling partway through a reply**, after its first word: the 15-second request timeout does not cover a stream that stalls, so only the time limit ends such a call, three and a half minutes in at the latest. A reply with neither words nor an action says nothing, and the silence then asks "are you still there?" (`ai_relay.empty_reply`).
- **A beep after her goodbye has gone and the 15 seconds are over:** the call has ended by then.
- **Caddy itself restarting** mid-call - a deploy that rebuilds the frontend recreates it - drops its line to Twilio with nothing holding the reconnect. It starts in about a second, inside Twilio's first two tries, but this is untested. What Twilio plays during a reconnect's gap: silence, as far as call 92 told.
- **A reply she was in the middle of when the line dropped:** the sentences already sent are kept as her turn, so she does not answer again - and her record counts that reply as said, a question at its end she never reached included; the lead's next words, or the silence's "are you still there?", carry the call on. Not heard on a real call.
- **The three minutes** were not heard on a real phone - every long test call ended first; they are left to the tests that move the clock by hand.
- **The Calls toggle** has its tests and was seen in a browser on the laptop (B57, B58); on production since 2026-12-12, not yet used there.
- **Holidays** are not known to her call backs, as they are not to the robot's hours.

## Decisions

| Decision | By | Date |
|---|---|---|
| The AI runs the call from the start ("run from start") | Client | 2026-11-05 |
| A medical question or an upset caller: a specialist now, or a call back | Client | 2026-11-05 |
| Twilio ConversationRelay with an OpenAI text model and an ElevenLabs voice, not OpenAI's voice-to-voice | Jeel | 2026-11-11 |
| The AI runs the whole call; the script only its backup - reversing "keep the script, hand off when off-script" of 2026-11-04. The backup replaced 2026-12-02, below | Jeel | 2026-11-11 |
| She follows a sales playbook, knows on every turn whether anyone can take the call, and ends every call with one of five actions | Jeel | 2026-11-11 |
| She can book a call back at a time the lead picks, and it reaches agents when due | Jeel | 2026-11-11 |
| What she knows is three JSON files, not database tables | Jeel | 2026-11-11 |
| A 3-minute limit; OpenAI checked before calling; any failure falls back to the script. The fallback replaced 2026-12-02, below | Jeel | 2026-11-11 |
| Tested on the dev number, deployed off, then switched on for every call - no partial share, no comparison report | Jeel | 2026-11-11 |
| The switch is a server command, not a hand edit | Jeel | 2026-11-11 |
| She says she is eDrugstore's virtual assistant if asked whether she is a person | Jeel | 2026-11-11 |
| Her voice Aria, with a tone line by line at stability 0.4 | Jeel | 2026-11-13 |
| The relay picks a call back up when the line drops, so a deploy mid-call keeps it | Jeel | 2026-11-13 |
| A voicemail's menu (A23) after the main AI agent work | Jeel | 2026-11-16 |
| Each reply in three steps - understand, decide in code, speak (`AI-BRAIN.md`, "Decisions") | Jeel | 2026-11-17 |
| The three minutes left to the tests, not heard on a real phone | Jeel | 2026-11-22 |
| Her switch also a superadmin's button on Admin > Configuration | Jeel | 2026-11-24 |
| Her failing in a bucket with no script: "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!", then a call back due now (B51) | Jeel | 2026-12-02 |
| No robot script in any bucket, antibiotics included: every call is hers; with her off for a bucket none of its leads is called; failing, or unable to take a call, the goodbye and a call back due now in every bucket (B54) | Jeel | 2026-12-02 |
| One switch for a bucket's calls, hers: her own switch joined into Calls - on only where both were (B58) | Jeel | 2026-12-06 |

## History

- 2026-12-29 · Read against F47 and F48: `seriCanTake` never the switch; with no bucket's calls on her next-day calls still go and her health is asked; the Calls switch and its toggle her calls to its leads only; Phase 11 built, no longer planned; the api's OpenAI check asked when a call needs it, not every minute · docs read against the code
- 2026-12-28 · Her next-day call is hers whatever the Calls switch: `seriGreeting` reads it for her own call alone; the dialler asks `readSeriTakesAnywhere`, and her health is asked for every bucket with a pack · F48
- 2026-12-28 · The Calls switch stops her outgoing calls only: `seriCanTake` no longer reads it, `seriGreeting` reads it for her own and next-day calls alone - a call that came to her is hers whatever it says · F47
- 2026-12-28 · The guard reads her newest answered reply that named a time, not only the last: a time agreed before the last details is booked · F36
- 2026-12-27 · `whoHas`: a hidden caller's number that is someone we hold - checked by name, their email not asked · F34
- 2026-12-27 · An email or number read back by code, exactly as kept · F32
- 2026-12-27 · On a call we placed - a list customer's 1 nobody took - "Sorry, nobody could pick up just now", never "Thanks for calling"; her context and the callback's reason say they asked for a person on our call · F31
- 2026-12-27 · Her next-day call: her first line by the code, the day never the time; yes the transfer, no a time offered · F27
- 2026-12-27 · Her own call's yes nobody took: she comes back on the line; a comeback checks no name we hold again · F23
- 2026-12-27 · A list customer's 1 nobody took goes to her, in `intake` · F22
- 2026-12-27 · On a call to us: an agent free - the offer, the transfer through the claim, her comeback when nobody takes it · F21
- 2026-12-27 · A call to us with nobody to ring goes to her when she can take it · F19
- 2026-12-26 · What she heard fills a lead's empty fields and a list customer's new email, recorded by Seri; her call back done the lead's missed-call one · F15
- 2026-12-26 · On a call to us: her own greeting - she answers for a busy team, then the first question - and only the details the pack's rule names · F14
- 2026-12-26 · A detail she keeps mid-call - not an ending: `call_details_heard` · F13
- 2026-12-26 · Whether she can take a call to us, asked by the api at once - `seriCanTake`, OpenAI's probe in the background · F11
- 2026-12-26 · Each session knows why the call is hers - `sales`, `intake`, `call_back` - and a call can hold her comeback after a transfer nobody took (`AI-RELAY.md`, "The TwiML"); a comeback rings nobody (`TRANSFER_RINGING_SQL`) · F10
- 2026-12-26 · A call's bucket for any call she takes - a call to us, a list customer's (`callBucketIdSql`); her streak counts them; a call to us waits on no machine verdict · F09
- 2026-12-26 · Not done: Seri answering a call nobody takes points to Phase 11 · Phase 11 planned
- 2026-12-17 · Her switches on production since 2026-12-12; a list call never hers, and list calls take the room when she cannot call; switching her on done - her first real calls still to watch; the migrations behind her columns · audit
- 2026-12-12 · The Calls toggle on production · B46
- 2026-12-12 · `settings.ai_agent` deleted by 045; a call picked back up takes the pack it names, every call she took naming one · B13
- 2026-12-06 · Her switch joined into the bucket's Calls switch (044): on, she calls its leads; on refused without the key or a pack, by the command as by the toggle; `npm run ai-agent`, her route and the Seri card gone; `bucket.switches_joined` · Jeel · B58
- 2026-12-02 · Every call hers, the robot's script removed: a bucket is called only with her on for it; a call she cannot take when answered - her switch off since it was placed, no key, no pack - gets the goodbye and a call back due now (`auto_call.seri_unavailable`); her failing, the same in every bucket, never "Sorry about that." and the script's first question (`fallbackAsk` gone); the ring says "Transfer · said yes"; `auto_call.answered` only `to: 'seri'`; OpenAI down stops every call, every bucket called being hers. Untrue since, and moved here: the fixed script "stays as her backup"; with her off "the script takes every call"; a bucket with no pack "the script's"; "On the script Twilio still posts what was heard after a hang-up" (Not done) · Jeel: no bucket keeps a robot script · B54
- 2026-12-02 · The Seri card switches the bucket picked at the top of Admin > Configuration · B31
- 2026-12-02 · Section 7 points a new bucket's Seri - her pack, her tests, her switch before its calls' - to `BUCKETS.md`, "How to add a bucket" · B44
- 2026-12-02 · Her failing in a bucket with no script: a goodbye in the bucket's voice, and a call back due now, open to everyone, booked with the result `callback_booked` - the lead first in the queue · B51
- 2026-12-02 · Her health per bucket: a bucket's last three fallbacks hold back that bucket alone, OpenAI down only the buckets whose calls go to her; every other bucket's calls go on; each hold logged with its bucket · B41
- 2026-12-02 · Her switch per bucket, `buckets.ai_agent_on` (039): each call follows its own bucket's; the command names the bucket; the Seri card switches the shown bucket's, refused for one with no knowledge pack. Status: live on production (Jeel), her first real calls not yet seen · B35
- 2026-12-01 · The test sets per pack: each pack's own cases and the shared ones, run by naming the pack; antibiotics' the same cases and prompts as before · B42
- 2026-12-01 · Each call gets its bucket's pack: the relay is handed every pack and takes the one the call's bucket names, for her brain, the safety check and the record; picked back up, the one she started with. A bucket with no pack is the script's, even with her on · B40
- 2026-12-01 · Safety allows the pack's own percentage, the policy takes the product objection from the pack, and a pack missing an id the code names stops the api · B39
- 2026-12-01 · Speak and understand read the campaign from the pack: no brand, offer or product written in their code; every prompt the same, byte for byte · B38
- 2026-12-01 · The campaign in the pack: the brand, the offer, her introduction, the other products and the product objection copied word for word into `campaign.json`, held to the code by a test; read by no call yet (B38, B39) · B37
- 2026-11-30 · Her knowledge is a pack per bucket, checked at start-up; each call records the pack's key with its version · B36
- 2026-11-30 · She takes a call in a bucket with no script: nothing she needs is the script's but her backup when she fails (B51). The relay reads the bucket's lines only, `ai_relay.no_lines` when there are none · B53
- 2026-11-30 · Her stop words and line are the call's bucket's (`CallSettings.lines`, B50); the script is still her backup, and a call with none is still refused - B53 lifts that
- 2026-11-30 · Her stop line and words are the call's own bucket's script, asked for with the call · B18
- 2026-11-30 · "OpenAI down before calling": each conversation gets one robot call, not each lead · B17
- 2026-11-27 · Rewritten to the Area template: the brain (section 12) to `AI-BRAIN.md`; the relay's settings, the TwiML, Twilio's messages and her tones to `AI-RELAY.md`; what she knows (section 5) to `AI-KNOWLEDGE.md`; section 8 is "Tests", section 9 "Data", sections 10 and 11 "Not done"; the call-by-call notes to the As built of A02, A09, A21 and A34; each ticket's build notes left in its ticket; "The seven decisions" (eight rows) into "Decisions"; the "Build tracker" section dropped - it said 22 tickets, and the tracker is the tracker. Fixed: lines that described the removed one-request brain - her instructions of about 3,500 words, the actions as OpenAI tools, the notes after the lead's turns; `Caddyfile` for `caddy/Caddyfile`; the TwiML's greeting, sent with its tone · D43, D42
- 2026-11-24 · On production through PR #31, migrations 022-024, with her switch off; the key set in the server's `.env`. Her switch on Admin > Configuration's Calls tab, beside the command · A22
- 2026-11-23 · After the review (`docs/REVIEW-2026-11-22.md`): `caddy/Caddyfile` in its own folder, mounted and watched, so a pull that changes it reaches Caddy by itself (Q11); a deactivated agent's call back counts as nobody's (D2); the docs read again against the code (R1-R9)
- 2026-11-22 · Review fixes in the call around her: a reply she was in the middle of when the lead hung up, or the line dropped, kept as her turn - before, it was lost and after a reconnect she answered the lead's words again (M6); "USD", "euros", `€` and `£` prices (M7); an unknown area code's time said as Arizona time - before, nothing made her ask and a lead in New York heard 2 PM Arizona as their 2 PM (H11) · `docs/REVIEW-2026-11-22.md`
- 2026-11-19 · The one-request brain removed (`AI-BRAIN.md`, History). With it went: the call's history starting with her whole instructions, built for the call (`buildInstructions` - who she is, how she speaks, the call, the notes of who is there, the five actions, the rules, the objections, the closing questions, every answer and product, then "## This call"; every call on a server shared its first 19,000 characters or so); the five actions as OpenAI tools in strict mode, and an action written in brackets taken all the same; the notes with the lead's turns; the wrap-up note sent to OpenAI, now only a marker; the answer test set. Kept, as the guard on the brain's action: `lineToAdd` and `toHandoff`'s rules that the answer test set had led to - the lead always hears a last line, and an action after a question waits · A34
- 2026-11-17 · A21 paused after call 112, and the brain rebuilt as three steps, A24-A33 (`AI-BRAIN.md`); A34 walked A21's checklist again on it, calls 113-140, done 2026-11-23. Before the new brain: silence held, not started again, by the lead "talking" with no words, and the specialist line never offering a person with nobody free (A25) · A24-A34
- 2026-11-13 · The line dropping handled, after Twilio's warning on call 91: before, the relay took a call once and refused Twilio's reconnect, so a deploy mid-call handed the lead "Sorry about that." and the script, or Twilio's application error if the api was still down; heard working on call 92 · A21
- 2026-11-13 · Found in the doc check after A20: a lead who talked to her had the text questions stop (rule 2d); her transfer counts as ringing for another call's "yes" - before, only the script's did, so while her transfer rang another call's "yes" heard the busy line · A20
- 2026-11-13 · A21's real calls began on the dev number: Aria and her tones, and the fixes after calls 89-111 - each in A21's As built · A21
- 2026-11-12 · A02's first test calls picked her voice (Rachel, then) and confirmed the relay's ground (`AI-RELAY.md`); A10-A20 built - the relay, her talking (her first sentence 0.66-0.90 s after the lead's words on the real API), its limits, the call going to her, what follows her part, her call backs and their place in the queue, the check before calling, voicemail while she talks, her conversation on the timeline, `npm run e2e` with her calls - each ticket's As built has its build notes. The wrap-up note was tried on the real model before it was kept: the first wording let her text the link with nobody there without asking · A02, A10-A20
- 2026-11-11 · A01 and A03-A09: the key and the switch, the knowledge loader, her instructions, the sentence check, her five actions (then OpenAI tools in strict mode), the call-back time rules, migration 022, and the answer test set, which chose `gpt-4.1-mini` - 133 of 134 cases, first word in 0.55 s (A09) · A01, A03-A09
- 2026-11-11 · Designed with Jeel. Why: the automated call was a fixed script that understands "yes", "no", "stop" and the keys 1, 2 and 9, and asks anything else once more before ending; on its first day, 250 calls, 82 leads hung up - most during the robotic opening, before saying anything - and 65 ended `no_response`. A hybrid that kept the script and handed off when off-script could not help those 82, and the script's voice and hers would change mid-call · the client's request, 2026-11-05
