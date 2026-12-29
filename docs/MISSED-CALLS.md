# Missed calls (Phase 11)

**Status:** In progress - on `main` since 2026-12-29 (PR #45), the walk done and the deploy Jeel's; built on `dev` from 2026-12-26: the permissions list (F01), every text checked against it (F02), the SMS box shut without one (F03), every automated call checked (F04), the missed-call text after Twilio's answer (F05), an agent who lets a call to us ring out switched off (F06), the database ready for Seri on any call (F07), a callback for a list customer (F08), Seri's session on any call (F09), why the call is hers and her comeback (F10), her readiness asked by the api (F11), the intake's rules (F12), a detail kept mid-call (F13), her words, the pack and the evals for the intake (F14), what she heard filling the record (F15), the queue and the card showing her callback (F16), what she heard on the pages (F17), how a call to us with her on it ends (F18), Seri answering when nobody is free (F19), and when a ring runs out (F20), putting a caller through when an agent comes free (F21), a list customer's 1 nobody took going to her (F22), her own yes nobody took bringing her back (F23), a hidden number asked for one (F24), who is due the next-day call and when (F25), the dialler placing it (F26), what Seri says on it (F27), the voicemail with the day (F28), the grants older code left out during the deploy caught up by the worker (F30), her words on a call we placed (F31), the read-back made by the code (F32), a date said without its year the next to come (F33), a hidden number that is someone we hold checked by name (F34), the end's log line saying what was saved (F35), a time agreed before the last details booked (F36), never silent after a refused action (F37), where the call stands in each of her replies (F38), a number kept only whole (F39), a spelled name kept as spelled (F40), only a US number its words bear out (F41), one question at a time and the name taken named in her brief (F42), a hidden caller's name said once or twice, not in every reply (F43), someone else on a number we hold asked their email (F44), her own voice from a caller's speaker no longer taken as theirs and the words of a time and an email listened for (F45), only a whole email kept, a pause partway waited through (F46), Seri answering whatever any bucket's Calls switch says (F47), and her next-day call too (F48) ([the tracker](missed-call-tickets/README.md)).

A person who wants us and whom nobody takes is never left at a goodbye. Seri, the AI
agent, answers the call, takes down only what we do not already hold - name, email,
when to call back - and books that callback, so the person is first in the queue at
their time. One who hangs up before giving a time gets Seri's call on the next
calling day. A list of permissions - call, text, where each came from - decides
who may ever be texted or called by the app: only leads from EZ Texting are texted.
The code it changes: `backend/src/api/twilio-webhooks.ts` (`/incoming`,
`/incoming/after`, `/auto/after`), `backend/src/db/calls.ts`, the relay and brain in
`backend/src/ai/`, the dialler in `backend/src/worker/auto-calls.ts` and
`backend/src/db/auto-dial.ts`, the queue's SQL, and every text's send path.

## How it works

### Who may be texted or called

The permissions list - who may be called or texted, where each permission came
from - is `PERMISSIONS.md`'s: a lead from EZ Texting call and text, a list customer
call, a 2 text, someone who called us call (F01). What this phase builds on it:

- **Every text** is checked where it is sent (`ezt-client.ts` `sendMessage`, beside
  the DNC check): a phone with no text permission is refused and recorded, as a
  blocked number is. So a pay-per-call caller and a list customer are never sent
  the missed-call text, and the agent's SMS box is shut for them - the box says so
  in a short badge (F02, F03).
- **Every automated call** - Seri's, the robot's list calls, the next-day call - is
  checked where it is locked (`startAutomatedCall`, `startListCall`) (F04).
- **An agent's own call** is not checked: a person decides, and the DNC list still
  stops it (`TWILIO.md`).
- The missed-call text goes out after Twilio has its answer, so the caller never
  waits on EZ Texting (F05).

### When Seri answers

A call a person wanted goes to Seri when nobody takes it, in four places:

| Where | Today | With Seri |
|---|---|---|
| A call to us, nobody free | the line, at once | Seri, at once - no ringing that nobody can answer |
| A call to us, rung 20 seconds, nobody picked up | the line | Seri |
| A list customer pressed 1, nobody took it | "Connecting you now", then the busy line - on no screen | Seri |
| A lead said yes on Seri's call, nobody took the transfer | the busy line | Seri comes back on |

On the last two the call is ours - they asked for a person on it, they did not call
us - so she opens "Sorry, nobody could pick up just now - I'll take a few details so
someone can call you back", never "Thanks for calling", and her callback's reason is
"Asked for a person on our call; nobody was free" (F31, found on the walk).

- **Seri can take it** when automated calls are on (`AUTO_CALLS`), the bucket has a
  pack, her key is set, and her health check passes (`seriCanTake`, `AI-AGENT.md`) -
  **never the bucket's Calls switch** (F47): it stops her own calls to its leads
  only - not her next-day calls (F48). Before, one bucket switched off silenced her for
  every caller, list customers too. The bucket is the lead's newest conversation's; a
  new caller's, the first bucket; a list customer's, their list's.
- **A call she could take is marked so** as it comes in. A caller who hangs up
  before she answers - during the notice or the ring - is missed with no text, and
  gets the next-day call. The agent a call rang is let go of it when she takes it,
  so they are free for the next.
- **When she cannot**, the caller gets today's line, a lead with text permission the
  missed-call text, and the person is first in the queue. Seri failing in the middle
  of a call says goodbye and books a callback due now, as on her calls today.
- A transfer's hold line stays - a list customer's 1, Seri's own yes: while someone
  is on a call or just off one, they hold as today (`AUTO-CALL-TRANSFER.md`, "The
  hold line"); Seri takes them when the hold ends with nobody, and the hold is over
  for that call.
- Seri answers at any hour, nights and weekends included. The time she books is
  inside agent hours, as on her calls (`AI-AGENT.md`, "Calls back at a time the lead picks").

### What Seri does on a call to us

1. **Says who she is** and that everyone is busy, so she will take their details.
2. **Checks who it is.** A name we hold is checked, never assumed: "Am I speaking
   with Ana?" - the phone may be a spouse's. No name: she asks for it.
3. **Asks only for what we do not hold:** the email - theirs, too, when the caller
   is someone else on the number (a no to the name we hold, or another name): the one
   we hold is not theirs (F44) - only a whole one: a pause partway through, and she
   waits for the rest (F46) - read back - the part before
   the @ spelled letter by letter, by the code, exactly as kept (F32) - and confirmed;
   a correction of part of it ("dot com") read back whole again. A caller who would rather not give one is not pressed.
4. **Asks when to call them back** - always. She says the time back and books it
   when they agree, as her callbacks are booked today. The time said back is her only
   question: nothing she adds after a question is said (F42) - on F29's walk a "No"
   to an added "any other questions?" dropped the time.
5. **A hidden number** - "No Caller ID", nothing we could call back: she asks for
   the best number, reads it back digit by digit, and only then - only a whole US
   number their words bear out: part of one is asked for again, never kept (F39, F41). A number that is
   someone we hold - a lead, a list customer - goes on as a call from it would: their
   name checked, an email we hold not asked (F34).
6. **Answers questions** about the offer from the bucket's pack, as on her calls.
7. **An agent comes free** while she talks: she offers to put them through. Yes -
   the transfer, as on her calls; nobody takes it - she comes back and carries on.
8. **Ends** saying when someone will call.

A stop said on the call blocks the number, as today. She never asks for medical or
payment details.

### What is saved

- **What she heard**, field by field, with whether she read it back and they
  confirmed - kept as heard, never changed.
- **A lead's empty fields** - first name, last name, email - filled from it, each
  fill recorded as an agent's save is (`lead.details_saved`), by Seri. A field
  that holds a value is never overwritten; a different value stays in what she
  heard, for the agent.
- **A list customer's email**, when it differs, as a new version of their details
  (`list_customer.details_saved`); the name stays in what she heard - the list's
  file is kept as uploaded (`CALL-LISTS.md`).
- **The callback** at their time, Seri's kind (`ai_booked`): to the lead's holder,
  or nobody's. A list customer can have one too. One callback per missed call: the
  missed-call callback of a ring to one agent is not booked beside it.
- **A hidden caller's number**: a lead made with it, as a new caller is
  (`PAY-PER-CALL.md`), once she has read it back.
- **No missed-call text** when Seri talked to them: nothing was missed.
- **A list customer's tries:** a time booked with Seri ends the robot's tries; a
  hang-up on her counts as a try, as today (`CALL-LISTS.md`).

### On the screen

- **The queue:** "Wants a call · Tue 10 AM" from the booking; at that time, first.
  A lead whose call nobody took and Seri could not answer is first with "Missed
  call", every lead, not only new callers.
- **The Missed calls card:** a list customer with Seri's callback shows the same
  words; one whose time has come is first.
- **The lead's and the list customer's page:** the fields filled; the call on the
  timeline with Seri's part and what she heard.

### The next-day call

For a caller who hung up before giving a time - while Seri talked, or before she
answered (during the recording notice, `TWILIO.md`, "Calls whose end never came").

- **Who:** a call Seri could take - never one from before this phase; nobody has
  got back to them since (`QUEUE.md`, "The tag", as for a missed call); a call
  permission; not on the DNC list; no next-day call for them yet; for a list
  customer, no robot try already due. One per person at a time, however many times
  they rang.
- **When:** from the next calling day (Friday's, Monday), at about the time of day
  they called, inside calling hours (`AUTO-CALLS.md`, rule 2). It is placed
  only while an agent has Taking calls on; a day with nobody moves it to the next
  calling day. Before new leads' first calls. **Whatever any bucket's Calls switch
  says** (F48): they called us, so it is no call to its leads - it needs someone to
  put them through to, not a bucket's calls on.
- **What she says first**, word for word, made by the code: "Hi Ana, this is Seri
  from eDrugstore. We see you called us yesterday. Can I connect you to an agent?" -
  "yesterday", or the day ("on Friday"), in their time zone; never the time.
- **Yes:** the transfer, as on her calls. Nobody takes it: she takes their details,
  as on a call to us. **No:** she offers a time, or ends.
- **No answer:** a voicemail with the day:
  "Hi Ana, this is Seri from eDrugstore. We saw you called us on Friday and wanted
  to get back to you. Please call us back at {our number}. Thank you, and have a
  great day!" - "Hi, this is Seri from eDrugstore." with no name. No offer in it.
- **One try.** After it, the person stays in the queue or on the card for an agent.
  It is never counted as a list customer's robot try.

### An agent who lets a ring run out

A call to us that rang an agent for its 20 seconds and nobody took turns that
agent's Taking calls off, as a transfer rung out does today
(`AUTO-CALL-TRANSFER.md`, "Letting a transfer ring out turns it off"): the next caller is not kept ringing
someone who is not there. Each agent of a ring to everyone whose ring ran out is
switched off; one who accepted, or whose ring the caller hung up on, is not. The
app bar says "Missed a call". With automated calls on, a lead's own agent with
Taking calls off is no longer rung alone for that lead's calls: the call rings
everyone free, so someone can pick up at once - and whoever accepts takes the lead
from them.

## Rules

1. **A call a person wanted is never a dead end.** Nobody takes it: Seri; Seri
   cannot: the line, and first in the queue.
2. **No text without a text permission, no automated call without a call
   permission.** The DNC list overrides both.
3. **Permissions are only added**, each with where it came from and when.
4. **Seri never overwrites what we hold.** What she heard is kept as she heard it.
5. **Seri asks for a name, an email, when to call back, and - only from a hidden
   number - a number.** Never medical or payment details.
6. **One next-day call per person at a time**, only while someone can take its
   transfer, and it never says the time.
7. **A list customer stays a list customer** (`CALL-LISTS.md`, rule 1): their
   callback and what Seri heard are theirs, on the Missed calls card.

## Data

New: the permissions list (phone, call or text, where from, the arrival, list
customer or call it came from, when) and what Seri heard on a call (the call,
field, value, read back and confirmed, when) - both add-only; a callback that may
name a list customer instead of a lead; on `calls`, Seri's columns allowed on a call
to us and on a list customer's call, a mark that Seri could take the call, her
comeback's start and end, and the call a next-day call returns; on `buckets`, the
next-day voicemail; a reason `missed_ring` for Taking calls turned off. Each table and column goes into `SCHEMA.md` with
the ticket that adds it.

## Code

| File | What it does |
|---|---|
| `backend/src/db/arrivals.ts` (`recordArrival`), `backend/src/db/call-lists.ts` (`createList`), and a new permissions rule and its SQL in `backend/src/core/` and `backend/src/db/` | Who may be texted or called (F01) |
| `backend/src/integrations/ezt-client.ts` (`sendMessage`), `frontend/src/pages/workspace/SmsCompose.tsx` | Every text checked; the SMS box shut (F02, F03) |
| `backend/src/db/auto-calls.ts` (`startAutomatedCall`), `backend/src/db/list-calls.ts` (`startListCall`) | Every automated call checked (F04) |
| `backend/src/api/twilio-webhooks.ts` | `/incoming`, `/incoming/after` and `/auto/after` hand a call nobody took to Seri (F19, F20, F22, F23); `/incoming/seri-after` ends her part (F18); the text after Twilio's answer (F05) |
| `backend/src/db/presence.ts` (`switchOffAfterMissedRing`) | An agent who let a call to us ring out switched off (F06) |
| `backend/src/ai/relay-store.ts`, `backend/src/ai/brain.ts`, `backend/src/ai/policy.ts`, `backend/src/ai/actions.ts` | Seri on any call, her comeback; her intake; a detail kept mid-call (F09, F10, F12, F13) |
| `backend/src/ai/health.ts`, `backend/src/api/index.ts` | Seri's readiness asked by the api, never waiting on OpenAI (F11) |
| `backend/src/db/lead-detail.ts`, `backend/src/db/list-customers.ts`, and a new module for what she heard in `backend/src/db/` | What she heard fills the record (F15); a hidden caller's number made a lead (F24) |
| `backend/src/db/queue.ts`, `backend/src/db/lead-state.ts`, `backend/src/core/queue-tags.ts`, `backend/src/db/missed-list-calls.ts` | "Wants a call · Tue 10 AM"; a missed lead first (F16) |
| `backend/src/worker/auto-calls.ts`, `backend/src/db/auto-calls.ts`, and a new rule for the day and its SQL in `backend/src/core/` and `backend/src/db/` | The next-day call (F25-F28) |

## Tests

| What | Where |
|---|---|
| Permissions written at each source, read, and checked before each text and automated call | unit tests for the rule, a live check, an upgrade check, `npm run e2e` (F01-F04) |
| Seri's intake: who, what is missing, the callback, the transfer when someone comes free | `ai/policy.test.ts`, the evals (`npm run ai:eval:understand`, `ai:eval:speak`) (F12-F14, F21) |
| Each of the four places handing to Seri, and today's line when she cannot | `api/__tests__/calls.test.ts`, `api/__tests__/auto-call-webhooks.test.ts`, `backend/scripts/calls-live-check.ts` (F18-F20, F22, F23) |
| What she heard saved, fields filled never overwritten, the callback booked | live checks (F13, F15) |
| The next-day call: who is due, when, what she says, the voicemail | unit tests for the day, a live check, `npm run e2e` (F25-F28) |
| Every path, end to end - a call to us nobody took, a ring run out, a 1, her comeback, a hidden number, an agent come free, the next-day call and its voicemail | `npm run e2e` (steps 12, 26b, 29b-29i) |
| Every path on a real phone on the dev number | F29; `npm run dev:call-back` places a next-day call at once |

## Not done

- **A second next-day call.** One try; then the person waits for an agent.
- **Seri's voice on the voicemail.** It is said by Twilio in the bucket's voice
  (`AI-AGENT.md`), as every voicemail is.
- **Seri's audio.** Her part is kept as text turns, as on her calls.
- **The bucket's Texts switch** stops taking in and the questions only; the
  missed-call text and an agent's text go out with it off (`ADMIN.md`).
- **Hold music for a call to us** while everyone is on a call: Seri answers instead.
- **Counts on the dashboard** - calls Seri took, callbacks she booked.
- **A nickname is someone else.** A first name heard that is not the one we hold -
  "Cal" for "Calvin" - is taken as someone else on the line: nothing more fills, and
  what she heard is kept for the agent (F15, `core/heard-details.ts`).

## Decisions

| Decision | By | Date |
|---|---|---|
| When nobody takes a call, Seri answers instead of the line, and takes what we do not hold - asked for by the client | Jeel | 2026-12-26 |
| The four places: nobody free; rung 20 seconds and nobody picked up; a list customer's 1 nobody took; Seri's own transfer nobody took | Jeel | 2026-12-26 |
| A list of permissions - call or text, where from, when - checked before every text and automated call: EZ Texting lead, call and text; uploaded list, call; a 2 pressed, text; called us, call; the DNC list, neither | Jeel | 2026-12-26 |
| Only SMS leads get the missed-call text; pay-per-call callers and list customers never - the client's decision. A list customer's 2 still sends the form's link: they asked for it | Jeel | 2026-12-26 |
| No missed-call text when Seri talked to them, nor when they hung up before a time (the next-day call instead); the text only when Seri could not answer | Jeel | 2026-12-26 |
| Seri checks a name we hold and asks only for what is missing: name, email, when to call back | Jeel | 2026-12-26 |
| The callback at their time; "Wants a call · Tue 10 AM" until then, first at that time | Jeel | 2026-12-26 |
| A list customer who leaves details stays a list customer, on the Missed calls card - never a lead | Jeel | 2026-12-26 |
| A hidden number: Seri asks for a number to call back, and only then | Jeel | 2026-12-26 |
| The next-day call says the day only - "yesterday", "on Friday" - never the time | Jeel | 2026-12-26 |
| The next-day call waits until an agent has Taking calls on; calling with nobody to take the transfer would make a bad impression | Jeel | 2026-12-26 |
| The next-day call's yes is transferred; no answer, a voicemail with the day - its words, above, checked by Jeel | Jeel | 2026-12-26 |
| An agent who lets a call to us ring out has Taking calls turned off, as for a transfer | Jeel | 2026-12-26 |
| Seri cannot take it: today's line, the text if they may be texted, and first in the queue | Jeel | 2026-12-26 |
| A lead's own agent with Taking calls off is not rung alone: the call rings everyone free | Jeel | 2026-12-26 |
| Seri answers every call that comes to her with nobody to take it - a call to us, a ring run out, a list customer's 1, her comeback - whatever any bucket's Calls switch says; the switch stops her own calls to its leads only (F47) | Jeel | 2026-12-28 |
| Her next-day call follows Taking calls - someone to put them through to - never a bucket's Calls switch: they called us (F48) | Jeel | 2026-12-28 |

## History

- 2026-12-29 · On `main` (PR #45), F01-F48; the deploy is Jeel's · Jeel
- 2026-12-28 · F48 built, Jeel's call: the next-day call follows Taking calls, never a bucket's Calls switch. F47 had left it with the switch - "an outgoing call, and the dialler's room for it is the switch's", Claude's pick while Jeel was away · F48
- 2026-12-28 · F47 built, Jeel's Part A: Seri answers every call that comes to her with nobody to take it whatever any bucket's Calls switch says; the switch stops her outgoing calls only, her next-day calls with them · F47
- 2026-12-28 · F46 built, found on F29's walk (call 1764): only a whole email is kept and read back; part of one while it is given, she waits for the rest · F46
- 2026-12-28 · F45 built, found on F29's walk (calls 1753-1762): Twilio's echo filtering on and Flux given the words of a time and an email - most of the walk's trouble was hearing, not understanding · F45
- 2026-12-28 · F44 built, found on F29's walk (call 1756): someone else on a number we hold is asked their email, the one we hold being the held person's · F44
- 2026-12-28 · F43 built, found on F29's walk (call 1755): the name taken on a call to us counted as said, so she says it once or twice, as on any call · F43
- 2026-12-28 · F42 built, found on F29's walk (call 1754): nothing after her first question is said; her brief names the name taken, so a word misheard is not a new name; context and a guard, no lines (Jeel) · F42
- 2026-12-28 · F41 built, found building F40: only a US number is whole, and a few digits are never made whole from the number read back unless the part is clear · F41
- 2026-12-28 · F40 built, found on F29's walk: a name spelled out is kept as spelled - by code, the model kept the name as heard · F40
- 2026-12-28 · F39 built, found on F29's walk: a hidden caller's number kept only whole - a part corrected makes the whole number, part of one is asked again · F39
- 2026-12-28 · F38 built, found on F29's walk: each reply on a call to us told the goal and where the call stands - what is taken, what is open, the time in words - and her goodbye the time booked; facts, not lines (Jeel) · F38
- 2026-12-28 · F37 built, found on F29's walk: after an action the call refused she always speaks - a booking's time said back to confirm - and the caller's next words are their own turn · F37
- 2026-12-28 · F36 built, found on F29's walk: a time named before the details, said back and agreed, is booked once they are taken - the check reads her newest reply that named a time · F36
- 2026-12-27 · F35 built, found on F29's walk: `call.finished` says the outcome saved, not only Twilio's · F35
- 2026-12-27 · F34 built, found on F29's walk: a hidden number that is someone we hold - their name checked, their email not asked · F34
- 2026-12-27 · F33 built, found on F29's walk: "January tenth" is next January's, not last · F33
- 2026-12-27 · F32 built, found on F29's walk: what she reads back is what is kept and confirmed · F32
- 2026-12-27 · F31 built, found on F29's walk: on a call we placed, never "Thanks for calling" nor "Called us" · F31
- 2026-12-27 · F30 built: the worker writes the grants the old code left out during the deploy, so no lead is left un-textable · F30
- 2026-12-27 · F29 begun: the end-to-end script covers every path (314 checks); `dev:call-back` for the walk; the walk and the deploy to come · F29
- 2026-12-27 · F28 built: the next-day call's voicemail - their name, the day, no offer (066) · F28
- 2026-12-27 · F27 built: the next-day call's first line by the code, the day never the time; her rules on it · F27
- 2026-12-27 · F26 built: the dialler places the next-day call first, only with someone free, never a list try · F26
- 2026-12-27 · F25 built: who is due Seri's next-day call and from when (065); nothing placed until F26 · F25
- 2026-12-27 · F24 built: a hidden number goes to Seri, who asks for one; a US number confirmed names the caller (064) · F24
- 2026-12-27 · F23 built: her own call's yes nobody took brings her back on the line; a comeback checks no name we hold again · F23
- 2026-12-27 · F22 built: a list customer's 1 nobody took goes to Seri; one she cannot take on the Missed calls card (063) · F22
- 2026-12-27 · F21 built: an agent free while Seri talks - she offers once; a yes rings through the claim; nobody takes it, she comes back once · F21
- 2026-12-27 · F20 built: every call to us she could take marked hers; a ring run out with the caller there goes to her, the rung agent let go · F20
- 2026-12-27 · F19 built: a call to us with nobody to ring goes to Seri when she can take it; marking every ring for her moved to F20 · F19
- 2026-12-27 · F18 built: a call to us she could take ends missed with no text and no missed-call callback, her result kept - by `/incoming/seri-after`, or the sweep - and counted in the dialler's room · F18
- 2026-12-27 · F17 built: a call to us Seri was on shows her part, her comeback and what she heard, on a lead's timeline and a list customer's page · F17
- 2026-12-26 · F16 built: every missed lead first; "Wants a call · Tue 10 AM" in the queue and on the card, first at its time · F16
- 2026-12-26 · F15 built: what she heard fills a lead's empty fields and a list customer's new email; her booking replaces the missed call's callback (062) · F15
- 2026-12-26 · F14 built: the intake's greeting, prompts, pack rule and evals · F14
- 2026-12-26 · F13 built: a detail kept mid-call, `call_details_heard` · F13
- 2026-12-26 · F12 built: the intake's rules in Seri's policy · F12
- 2026-12-26 · F11 built: whether Seri can take a call to us, asked by the api at once · F11
- 2026-12-26 · F10 built: each session's mode, and her comeback on a call · F10
- 2026-12-26 · F09 built: Seri's session on a call to us and a list customer's call, whom she talks to, its bucket · F09
- 2026-12-26 · F08 built: a callback for a list customer · F08
- 2026-12-26 · F07 built: the database lets Seri be on a call to us or a list customer's, and come back · F07
- 2026-12-26 · F06 built: a ring let run out switches the agent off; a lead's own agent switched off is not rung alone · F06
- 2026-12-26 · F05 built: the missed-call text after Twilio's answer · F05
- 2026-12-26 · F04 built: every automated call checked against the permissions list · F04
- 2026-12-26 · F03 built: the SMS box shut for a lead with no text permission · F03
- 2026-12-26 · F02 built: every text checked against the permissions list · F02
- 2026-12-26 · F01 built: the permissions list, owned by `PERMISSIONS.md` from here · F01
- 2026-12-26 · The next-day voicemail's words checked · Jeel · F28
- 2026-12-26 · Decided: a lead's own agent with Taking calls off is not rung alone - everyone free rings · Jeel · F06
- 2026-12-26 · Written: the design and the tickets F01-F29, read against the code by a review before they were final · the client asked for Seri to answer the calls nobody takes and call back those who hang up, and for texts to go only to SMS leads · Phase 11
