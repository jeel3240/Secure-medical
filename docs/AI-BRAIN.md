# Seri's brain: understand, decide, speak

Each of Seri's replies on a call is made in three steps: OpenAI **understands** what the lead just said, as short labels; tested code **decides** what she does next, from a record of the call; and OpenAI **speaks** it in her own words - the client's approved answers and her introduction said by code, word for word. The brain is one object per call, `Brain` in `backend/src/ai/brain.ts`, with `understand.ts`, `policy.ts` and `speak.ts`, and OpenAI reached only through `openai.ts`. Everything around it - the stop check, every sentence checked, being talked over, the limits, the voicemail wait and how her part ends - is the call's, [AI-AGENT.md](AI-AGENT.md).

## How it works

```
the lead's words (Twilio)
  ├─ a stop, or key 9 ─────────────► the call's own stop check: opted out, no brain (AI-AGENT.md)
  └─ who is there (database), then the brain:
       1. READ     what the lead heard of her last reply → the record
       2. UNDERSTAND  a bare "yes" or "no" to her yes-or-no question → no OpenAI
                      anything else → OpenAI, short JSON labels - often already started
                      on the words while the lead was saying them
       3. DECIDE   the record and the labels → her moves (code, tested)
       4. SAY      approved answers and her introduction → by code, at once
                   the rest → OpenAI streams her words → each sentence checked → Twilio
                   an ending → its action, checked again by the call
```

The brain sits behind the same interface the call already asks for a reply, `SeriModel` (`openai.ts`): it is handed the call's history and gives back her words as they are written, then her action if the reply ends the call - or `quiet`, nothing to say on purpose. It is wired in `backend/src/api/index.ts`, one per call, with the understand and speak requests built from `OPENAI_API_KEY`.

### 1. Reading the call

Before each reply the brain reads, from the call's own history, what happened since its last one:

- **What the lead heard of her last reply.** The call keeps only what Twilio says was heard when she is talked over (`AI-AGENT.md`, section 1). Heard whole, or at least 60% of what she was given to say (`HEARD_MOST`), every move of it counts; cut off sooner, what she stated counts but not a question they barely heard - except the opening, which counts once any of it was heard, and the time said back, which counts as asked. Nothing heard: the decision is dropped. `markSaid` (`policy.ts`) adds to the record only those moves, so an offer cut off before it was made was never made.
- **The time said back, talked over before the time itself** counts as asked but `unheard`: a "yes" to it has her say the time again, never books it.
- **A sentence the safety check replaced** with the specialist line: the conversation puts a marker in the history (`REPLACED_NOTE`), and the record keeps the approved answers said before it, then the line itself and its question - a person offered with someone there, a call back asked for with nobody (`saidWithSpecialistLine`). The ending she had decided does not count.
- **An action the call refused** (a tool note in the history): the policy was wrong. Its ending never counts, the next reply is decided with no acts - the policy's safe move - and `ai_policy.guard` is logged. Nothing left to say but the ending, `afterRefusal` says what the action needed, asked again - never silence: a booking's time said back to confirm, agreed afresh; a transfer with nobody, everyone busy and the time asked; else her open question (F37). The refusal is that turn's only: the lead's words after the note are understood as their own turn - before, the note stayed after her last reply and every turn was read as the refusal, silent (call 1752).
- **The three minutes** (`WRAP_UP_NOTE` in the history): the record marks the closing offer due (`wrapUpDue`).
- **Who is there**, from the note on the lead's last turn wherever it is - `[Who is there: someone free]` (`whoIsThereNote`, `instructions.ts`). The call reads it from the database before it asks the brain (`AI-AGENT.md`, section 3), one after the other: a database read is quick beside OpenAI's second or so, and the understand step has often started already.
- **How often her replies since the greeting said the lead's name** (`timesNamed`) - the greeting is one, so after one more the brief says not to say it again.

### 2. Understand

`understand.ts` builds the request; `openAiUnderstand` (`openai.ts`) asks `gpt-5.4-mini` with no reasoning, for strict JSON (`understandFormat`).

- **The answer** is the acts in what the lead just said, each once, in the order said, as short labels: the plain acts (`confirm_identity`, `interested`, `not_interested`, `not_now`, `wants_person`, `wants_callback`, `wants_link`, `agrees`, `declines`, `emergency`, `wrong_person`, `stop`, `unclear`, `checking_line`, `repeat`, `backchannel`, `machine`, `other`), `asks:<answer id>` - or `asks:uncovered`, `asks:real_person` - and `objection:<id>`. A no carries its `reason` - `closed`, `timing` or `product`; a call-back time carries the parts the lead said - day as said, hour, minute, AM or PM - never a date the model worked out. `not_interested` and `wrong_person` are plain acts, not objections, so each has one label. `parseActs` refuses anything else.
- **The prompt**'s first part is the same on every call of a pack and every turn - what each label means, the answer ids with three sample questions each, the objection ids with what leads say (`understandSystem`) - so OpenAI keeps it read (`prompt_cache_key`). The brand, and the product a lead may turn down with its example - the first of the product objection's `lead_says` - are the pack's campaign (B38, `AI-KNOWLEDGE.md`, "The campaign"). Then the turn: up to four turns before, what Seri just said, what the lead just said. Its definitions say, among others: label only the line just said; read a misheard line as most likely meant, and one that still makes no sense where it comes as `unclear`; a question is always `asks`, never `other`; who runs the company or who will call back is `asks:uncovered`; wanting to look on their own first is `objection:think_about_it`, not `not_now`; "I don't want to talk" to an offer or to "When would be a good time?" is `declines`; "I want to talk with you", said to Seri, is not `wants_person`; a voicemail's greeting or menu is `machine`.
- **On a call to us** (F14, `mode` `intake`): the prompt's first line says the caller rang the brand and Seri answered, and a section of its own, "On this call", adds three labels - `gives_name`, `gives_email`, `gives_number` - with their values in the answer (`name` first and last, `email`, `number`; `understandFormat`). `parseActs` writes each as heard: an email in small letters with " at " as @ and " dot " as a full stop (`emailAsWritten`), a US number as +1 and its ten digits (`numberAsWritten`); a label with no value is dropped, never invented, and on her own calls the three are labels it does not know. Its definitions say, among others: words said one after another with no "dot" are written together - "ben cole at example dot com" is bencole@example.com; a name inside an email is not `gives_name`; "No, this is her husband, Mark" is `wrong_person` and `gives_name`. Her own calls' prompt, format and labels are the same byte for byte as before.
- **The fast path** (`fastPath`): a bare "yes" or "no" - "Uh, yes please.", "No thank you." - to one of her yes-or-no questions is read without OpenAI - on a call to us her name check and her two read-backs too (F14). "Okay" never is.
- **Started early** (`Brain.prefetch`): with `partialPrompts` on, Twilio sends the lead's words while they are still speaking. Once they have stayed the same for 150 ms (`PREFETCH_SETTLE_MS`), the understand step is asked about them, exactly as the reply would ask it. When the final words match - small letters, no punctuation - the reply uses that answer, often already back (`understood: "early"`); when they differ, it is dropped and the final words asked as before. A bare yes or no starts nothing; newer words drop an older start; the reply stopping - talked over, too slow, the call closed - stops it too, and nothing more is decided.
- **An answer it cannot read** is a line not made out: `unclear`, and she asks them to say it again (`ai_brain.unreadable`). **OpenAI failing** throws, and the call falls back: a goodbye, and a call back due now (`AI-AGENT.md`, section 6).

### 3. Decide

`policy.ts`, pure: no OpenAI, no database, no clock of its own.

- **The record** (`CallState`): the stage (greeting, talking, closing); whether they said it is them; their interest; how many clear no's; whether she asked why; each offer - a person, a call back, the link, the other products - how often made and its answer; her open question; the call-back day named and the time said back; lines misheard in a row; how often each approved answer and the specialist line were given; whether "everyone is busy" was said; whether a question was a specialist's; how many replies since she came back to her question; whether she asked "anything else?"; the three minutes; how her last two replies began.
- **`decide(record, acts, context)`** - the context is who is there, the time, the agents' hours, the lead's zone from the area code, and the knowledge - returns her moves for the reply and the record with what the lead did. The moves: `opening`, `answer` (said by code, or briefly in her words when asked again), `specialist`, `virtual`, `objection` (worded from its `approach`), `ask_why`, `offer`, `busy`, `ask_time`, `confirm_time`, `ask_repeat`, `still_here`, `say_again`, `which_next`, `return_to`, `anything_else`, and `end` with its action. No moves at all: she says nothing and listens on. The rules it keeps are below, "Rules".
- **A call-back time is worked out here, never by the model** (`resolveTime`, `timeMoves`): the parts the lead said, on their own clock - no AM or PM read as people mean it, 8 to 11 the morning, 12 noon, 1 to 7 the afternoon; no day named, today if the time is still ahead, else tomorrow; a date before today - understand writes this year's on a day and month - the next to come, so "January tenth" said in December is next January's (`dateAhead`, F33) - then checked by `checkCallbackTime` (`callback-time.ts`, `AI-AGENT.md` section 4).
- **`markSaid(record, moves)`** adds what she said, once the lead has heard it; `markOpening` keeps the first two words of each reply, for speak.

#### On a call to us - the intake (F12)

A call nobody took (`MISSED-CALLS.md`) starts from `startIntake`, its record
`mode: 'intake'` with what is still to take (`IntakeSlots`), and `decide` runs its
own path (`decideIntake`): what the caller says fills the slot her open question was
for, each detail kept as heard (`save` - the action F13 makes of it), then the next
question, in order:

1. **a number** - only from a hidden number (F24): asked, read back digit by digit,
   confirmed - only a whole one, a US number (`isWholeNumber`, F39, F41): part of one is never kept, and
   the whole number is asked for again (`ask_number`, `partial`); a correction of one
   part of the number read back is the whole number corrected (understand's
   `gives_number`) - which part only when they say it, or give the last four: fewer
   than ten digits said otherwise, only those are kept, never a number the model made
   whole from the read-back (`numberFromWords`, `digitsSaid`, F41); as it is read back the brain asks whose it is (`whoHas`, a lead first,
   else the newest list's customer - read-only), kept as `numberHolds`, and once it
   is confirmed a first name we hold is checked rather than asked and an email we
   hold is not asked for (F34);
2. **the name** - the one we hold checked ("Am I speaking with Ana?"), or asked; a
   "no, that's not me" asks theirs - never ends the call, as on her own calls; a name
   spelled out is kept as spelled - "Kristin, k r i s t e n" is Kristen - by code from
   the lead's words (`withSpelling`, F40);
3. **the email** - only when we hold none, or the caller is someone else - a no to the
   name we hold, or another name in its place, by the rule the record fills by
   (`heardIsHeld`): the email we hold is the held person's, so theirs is asked (F44,
   call 1756: "No. It's Ben." went on to the time); only a whole email - a name, an @, a
   domain (`emailShaped`, F46): part of one while they give it - a pause after the part
   before the @ - and she says nothing, so their next words come with it and are read as
   one turn; part of one as she read one back, and the whole is asked for again
   (`ask_email`, `partial`) - on F29's walk the part was read back as their email and
   the rest joined to it with two letters lost (call 1764); asked, read back with the part before
   the @ spelled letter by letter and the rest said as words (F14), confirmed; "I'd
   rather not" moves on; a correction of part of it after the read-back - "Dot
   com." - is the whole email as corrected (understand's `gives_email`, F32), read
   back again;
4. **the time** - always: said back and agreed, as on her own calls (`timeMoves`); a
   time agreed early is kept while the details are taken.

**The read-back is the code's** (F32, `readBackLine`, `backend/src/ai/speak.ts`): the
email or number exactly as kept - "Let me read that back: b e n at example dot com.
Is that right?", a number "4 8 0, 5 5 5, 0 1 2 3" - said after anything else in the
reply, never worded by speak, whose brief then holds no question and no email of its
own. Until F32 speak worded it from the value, and on F29's walk it read back "gmail
dot com" while the record held "gmail dot month": the yes confirmed the record. Now
what she says is what a yes confirms.

With the time agreed and nothing left, the call back is booked - "Called us; nobody
was free" its note; on a call we placed (`ours`, from the call's direction: a list
customer's 1, her own call's yes nobody took, F31) "Asked for a person on our call;
nobody was free" - and the call ends. On such a call her brief never says "they
called us", and understand's context names both ways in. A question about the offer is answered from
the pack on the way; a stop blocks the number; asking for a person with nobody free
is told so, once; three lines she cannot make out end it. Her greeting - said by
Twilio - asks the first question (`intakeGreeting`, F14; `AI-AGENT.md`, "How a call
goes"), so the record starts with that question open.

**Her comeback** (F21, F23 - `startIntake` with `back`): a name we hold was checked
before the transfer, so it is not checked again - the time is open, as her greeting
asks it, and an email still missing is asked after it. No name held: asked, as at
the start.

**Someone free while she takes the details** (F21, `whoIsThere` read before every
turn): she offers to put them through - `offer` `connect`, once, in place of her
next question, never when nothing is left but the booking - and a yes, or asking for
a person at any point, is `transfer_to_agent`. Someone only coming is no offer: a
call to us has no hold line. Nobody free by the yes: told so, once, and on with the
details. A no is kept (`offers.connect.answer`), and the offer is not made again.
An answer's offers are not made on such a call - `decideIntake` says
the answer alone - so a caller with no text permission is never offered the link.

A `save` move (F12) becomes a `detail` event, yielded before the reply's words (F13);
it says nothing.

#### Her next-day call - `call_back` (F27)

`startCallBack`: her greeting named them and asked "Can I connect you to an agent?",
so the record starts as her own call's does past the opening - the person theirs
(`identity`), interested (they rang us), a person offered, `offer_connect` open - and
`decide` runs her own call's rules from there: a yes is `transfer_to_agent` with
someone free or coming (nobody: busy, and a time); a no makes the call-back offer,
then a goodbye; a time is said back and booked - "Called us; we called back - wants a
call back."; a question is answered from the pack; a stop is a stop. Speak is told
the call returns one they made to us, and not to bring up the offer unless they ask;
understand reads the line as said on such a call. The call-back offer is worded as one
question, the time asked only after a yes - on every call, as the eval found her asking
two (`OFFERS.callback`, `speak.ts`).

### 4. Say

- **By code first** (`codeLines`, `speak.ts`): each approved answer exactly as the client wrote it, in a tone chosen for it, `{callback_number}` read digit by digit (`answerLine`); then her introduction - the campaign's `opening_line`, the call's pack's (B38) - when nothing else in the reply needs her words - a bare "Yes." to the greeting, or an approved answer and the introduction. Antibiotics':

  > This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like to hear more about it?

  With anything speak must word - "Yes. Who is your CEO?" - speak words the whole reply, the introduction included, so her one question stays the last thing she says.
- **Then speak**, when a move needs her words (`needsSpeak`): `openAiSpeak` streams `gpt-4.1-mini`, with no tools - she decides nothing. Its messages (`speakMessages`):
  - **her persona** (`speakSystem`), the same on every call of a pack up to the call's own details, so OpenAI keeps it read: who she is - the campaign's brand; on a call to us (F14) its own first line - the caller rang the brand, everyone was busy, she takes only what is missing and when to call, in one of her tones, `[curious]` when she asks - and the greeting Twilio said in the call's details; that what she does is already decided and she only words it; the playbook's style; the campaign's offer line - antibiotics' "up to 25% off your first order" - exactly so; never that she doesn't know, can't answer, or don't have it; never the same sentence twice; her tones; the rules and the never list; the products she may name; and the call's own details (`callPart`, `instructions.ts` - the time, the lead's zone, the agents' hours, and the next days that have hours, a weekend tomorrow said plainly);
  - **the last six turns**, plain words, no tones; then what code has already said of this reply, as her own words - without it she answered the lead's question again after the approved answer;
  - **the brief** (`replyBrief`): the moves in order, each a plain instruction with its facts (`moveBrief`) - "Say the time back as a question, in exactly these words for the time: "tomorrow at 2 PM your time""; with nobody free, never offer to connect anyone or mention who is free; "This is your last line: no question in it." for an ending, else at most one question, last; how her last two replies began; their name already said - the name we held, or on a call to us the one taken on it, given or checked from a hidden number (F43: counted only from the record, a hidden caller heard "Jeel" in four replies running, call 1755); "everyone is busy" already said; and, on every reply but the opening and her question about the offer, that they have already heard the offer - on a call to us instead never to bring it up (F14). On a call to us, after the steps, where the call stands (`whereItStands`, F38): the goal - the team calls them back at a time they agree, so she takes down only what is still needed - then their number when one is needed, their name - named once taken, so a word misheard later ("ten" heard as "Payne", call 1754) is not taken for a new name (F42) - their email - each not given, read back and not yet said to be right, confirmed, or held - and the call back in words, agreed or not; for her to know, never to read out, nothing said to be confirmed, taken down or booked unless it is. A booking's goodbye is told the day and time booked (`BriefClock`, `endLine`). Facts, not lines: on F29's walk she thanked a caller for confirming a number never confirmed, and said "today" for tomorrow at 12 (call 1752). A read-back gives the email as heard and a US number without its +1 (`numberAsSaid`), each ending on its question. The opening's brief - "Seri from" the brand, the offer - and the other-products offer name the campaign's words (`offer_brief`, `products_line`): her code holds no campaign's words, so a lead hears only their bucket's offer (B38).
- **Any other reply** is said as speak writes it, up to and with her first question - nothing after it (`throughQuestion`, F42), noted as `ai_brain.after_question` when what was cut was words. Her brief already says one question, last; on F29's walk (call 1754) she still added "Do you have any other questions for me?" after the time said back, the caller's "No" answered that, and the time was dropped as refused. The confirm-time step also says why - their yes or no answers it, and a second question leaves which one they answered unclear.
- **An ending**: in a reply that ends the call, a sentence with a question in it is never said. Then the action, handed to the call as a tool call - the call checks it again (`toHandoff`, `AI-AGENT.md` section 3) before it is taken. An opt-out the understand step read in words the stop check does not catch needs no speak: the call says the bucket's stop line (`buckets.opt_out_body`).
- **Nothing to say** - a voicemail's greeting, an "okay" with no question open - is `quiet`, so the call does not warn of an empty reply.

### The models

| Step | Model | Chosen because |
|---|---|---|
| Understand | `gpt-5.4-mini`, reasoning `none` (`UNDERSTAND_MODEL`, `UNDERSTAND_EFFORT`) | The fastest to a whole answer of eight models; on the labelled lines 94.5% over three runs, every stop, wrong person and wanting a person read right. `gpt-5.6-terra` read 95.8% but 0.16 s slower on every turn that needs both steps; `gpt-5.6-luna` 94.2%, with two of 16 "wants a person" wrong; `gpt-4.1-mini` 92.1% in 0.70 s; `gpt-5.4-nano` 79.9% |
| Speak | `gpt-4.1-mini` (`SERI_MODEL`) | The fastest to a first word (0.52 s), and the model A21's real calls shaped her voice and tones on |

Both are in `backend/src/ai/model.ts`, each asked with a cache key so the part of the request that is the same on every call stays read (`UNDERSTAND_CACHE_KEY`, `SPEAK_CACHE_KEY`). The robot asks both before it places calls (`openAiProbe`, `AI-AGENT.md` section 6).

### How fast

OpenAI's own time, measured 2026-11-17 from a laptop over 194 lead lines - the answer test set's last lines and A21's real ones - every way of asking shuffled together, 3,298 requests (A24):

| Step | Model | Median | Slowest tenth |
|---|---|---|---|
| The one-request brain it replaced (first word or action) | `gpt-4.1-mini` | 0.61 s | 0.81 s |
| **Understand** (the whole answer) | `gpt-5.4-mini`, no reasoning | **0.71 s** | **0.87 s** |
| | `gpt-5.4-nano` / `gpt-4.1-mini` / `gpt-5.6-luna` / `gpt-5-nano` (minimal) | 0.76 / 0.77 / 0.78 / 0.80 s | 0.99 / 1.02 / 0.96 / 1.00 s |
| | `gpt-4o-mini` / `gpt-5.6-terra` / `gpt-6-luna` | 0.86 / 1.05 / 1.05 s | 1.07 / 1.30 / 1.43 s |
| **Speak** (first word) | `gpt-4.1-mini` | **0.52 s** | **0.61 s** |
| | `gpt-5.6-luna` / `gpt-6-luna` / `gpt-5.4-mini` / `gpt-5.5` / `gpt-5.6-terra` | 0.55 / 0.61 / 0.63 / 0.70 / 0.78 s | 0.74 / 0.86 / 0.84 / 0.89 / 1.01 s |
| Both, one after the other (first word) | `gpt-5.4-mini` + `gpt-4.1-mini` | 1.21 s | 1.44 s |
| One request writing labels, move and words (the words' first character) | `gpt-4.1-mini` | 0.83 s | 1.09 s |

Not every turn needs both steps: of A21's 103 real lead lines, 39 were a bare yes or no (speak alone) and 20 a question with an approved answer (understand alone, the answer said by code); only 44 needed both. Timed that way, 0.75 s median and 1.36 s at the slowest tenth. On a real call our server, the first sentence being whole and Twilio come on top (`AI-RELAY.md`, "Timings"): on A34's calls her replies mostly started 0.4 to 3.0 seconds after the lead's words reached us, most of it OpenAI's own time, which changes from minute to minute. The head start from the partial words saves at most the gap before Twilio's end of turn, about a fifth of a second; her introduction after a bare "Yes." is said 12-16 ms after the words, by code.

### Picking a call back up

When the line drops and the call is picked back up (`AI-AGENT.md`, "When the line drops"), the brain starts from the last record kept (`recordFromTurns`): with its reply counted as said if her turn followed it - not "One moment...", not "are you still there?", and not a reply Twilio said nothing of - else as it stood before that reply. A record from another version of the policy (`POLICY_VERSION`), or none, starts past the opening, the lead confirmed, no question open.

## Rules

What the policy holds on every reply (`decide`, `policy.ts`). Each is a test in `policy.test.ts`. The answer and objection ids it names, and the labels the understand step defines, are `REQUIRED_IDS` (`policy.ts`): every pack must have each, or the api refuses to start (B39, `AI-KNOWLEDGE.md`, "The rules the files keep" - the loader's checks).

1. **First, whatever else was said:** a stop ends the call as an opt-out; an emergency gets the approved `emergency` answer and ends the call (`end_call`, `emergency`); a line that is only a voicemail's greeting or menu (`machine`) gets nothing - she says nothing, and the beep decides (`AUTO-CALLS.md`, "Voicemail").
2. **The wrong person only before they said it is them.** Said plainly, or a no to "Hi, is this John?", she apologises and ends (`wrong_person`). After they confirmed, such a line was misheard (rule 12).
3. **The opening once, at the start.** Any answer to the greeting gets the opening - a first question it does not cover answered first. Asking at the greeting for a person, a call back or the link, or "I'm busy", is answered as asked instead. Later, "Hello. Hello." is "I'm here" and her open question again.
4. **"Yes" to the greeting is not interest** - it says only that it is them. **"Okay" is never a yes:** her open question once more, then she listens.
5. **A yes:** with someone free or coming, an offer to connect, and a yes to that puts them through - a call back offered instead once they turned a person down. With nobody, "everyone on our team is busy" said once, then when would suit. Asking for a person puts them through at once with someone there; with nobody, the same busy and when.
6. **A no:** the first gets why, asked alone, nothing offered with it; another clear no ends the call (`not_interested`). A reason that leaves a door open gets one offer - the timing ("not right now"): a call back; not the product itself (antibiotics' "I don't need antibiotics" - the objection its pack's campaign names, `product_objection`, B39): the other products - and a no to it ends the call. A person turned down after a yes gets a call back instead; a call back turned down after a yes, the link once, counted as a no. A no to "What time?" is a no to the call back.
7. **A no said with a question is not a clear no:** the question is answered, the no kept on the record, and the call goes on - "anything else?" in place of the ending.
8. **"I need to think about it", "I want to look myself":** the link is offered, even when it is read as not now as well; only a plain no read with it goes the no's way.
9. **Questions:** an approved answer is said by code, word for word; asked again, briefly in her words. A question no answer covers is the specialists' to answer - never "I don't know" - and asked again, the same in new words. "Are you a real person?": she is the brand's virtual assistant - the pack's. At most two are answered in a reply; asked more at once, she says she will take them one at a time and asks which first.
10. **After an answer, one question to go on with.** After a question about their own health (`medical_question`, `which_medication`), the answer's offer first - a person with someone free or coming, a call back with nobody. Otherwise her open question, come back to once every three replies at most (`RETURN_EVERY`) - a question new to them may be come back to at once - else an answer's offer, else "anything else?", never two replies running.
11. **Offers by who is there, each once:** a person only when someone is free or coming; with nobody, a call back. An offer turned down or let pass is not made again.
12. **Misheard:** asked to say it again; twice, the link offered as a simpler choice - unless they turned it down; three times, a goodbye (`end_call`, `other`).
13. **"Say that again", "I don't understand":** her last reply again, more simply - the same facts, nothing new and no offer, ending with its question if it had one. A question beside it is answered instead.
14. **A call back:** its time worked out by code on the lead's clock and checked by `checkCallbackTime` - a weekend keeps the time on the lead's clock (Saturday at 3 is Monday at 3), a time outside the hours becomes the next opening - said back as a question ("So that's tomorrow at 2 PM your time?"), and booked only after a yes to it, with a reason from the record. A yes read as asking for the call back again books it all the same.
15. **A day said alone** ("How about Sunday?") is asked for a time only if that day has one a call back can be booked at (`bookableAt`, quarter hour by quarter hour on the lead's clock). If not - a day the team does not work, its hours over, or more than two weeks ahead - why first, then what time on the next day that has one.
16. **The three minutes:** with her next reply, the closing offer - a person if someone is free or coming and they have not turned one down, else a call back, else the link; then an ending.
17. **"Anything else?" - "No, that's all":** interested, a person offered - with nobody, when would suit; interest unknown and no person offered yet, back to the offer; otherwise a goodbye.
18. **The shape of a reply:** at most one question, and it comes last; nothing after an ending, and an ending never asks (`shape`). What speak writes after her first question is never said (`throughQuestion`, F42).

## Data

- **The record of each reply** is one add-only `system` turn in `call_ai_turns`, text `Record of the reply (the brain)` (`RECORD_NOTE`), with its data in `call_ai_turns.data` - migration 024, only on `system` rows (`SCHEMA.md`). The data (`BrainRecord`): the policy's version; how the lead's words were read - `fast`, `openai`, `early` or `refused`; the acts as labels; the moves; and the call's record before the reply and once said whole. "Why did she say that?" is the row before her turn.
- **Not free of words:** an approved answer's text as code said it, the time said back and the time first asked for, the day named as a label ("tomorrow", "monday"), and the first two words of her last two replies (`openings`), which can be the lead's name. In the database like every turn, **never in the logs**.
- **Logged per reply**, without a word said: `ai_brain.turn` - how it was understood, how long understanding took once the lead had finished (`understandMs`), the partial words that came and the head start they gave (`partials`, `lastPartialMs`, `headStartMs`), how many acts, the moves, the action. Also `ai_brain.unreadable` and `ai_policy.guard` (`LOGGING.md`).
- The timeline and a call picked back up pass over the record, as over every `system` note.

## Code

| File | What it does |
|---|---|
| `backend/src/ai/brain.ts` | `Brain`, one per call: reads the history, understands, decides, says; `prefetch`, the early start; `recordFromTurns`, `saidWithSpecialistLine`, `RECORD_NOTE` |
| `backend/src/ai/understand.ts` | The understand step, pure: `understandSystem`, `understandMessages`, `understandFormat`, `parseActs`, `fastPath`, `actLabel` |
| `backend/src/ai/policy.ts` | The decide step, pure: `CallState`, `Act`, `Move`, `decide`, `markSaid`, `markOpening`, `wrapUpDue`, `resolveTime`, `POLICY_VERSION` |
| `backend/src/ai/speak.ts` | The speak step, pure: `speakSystem`, `replyBrief`, `moveBrief`, `speakMessages`, `answerLine`, `codeLines`, `needsSpeak`, `timesNamed`, `whereItStands`, `throughQuestion`, `hasWords` - the briefs and the code lines given the call's campaign, and where her streamed words stop |
| `backend/src/ai/openai.ts` | The one place a call reaches OpenAI: `openAiUnderstand`, `openAiSpeak`; `SeriModel`, what the call asks of the brain; `plainError` |
| `backend/src/ai/model.ts` | The two models and their cache keys |
| `backend/src/ai/instructions.ts` | The call's own details for speak (`callPart`), the greeting (`welcomeGreeting`), the lead's name made fit to say (`cleanFirstName`), the note of who is there (`whoIsThereNote`) |
| `backend/src/ai/callback-time.ts` | When a call back may be booked and how its time is said (`AI-AGENT.md`, section 4) |
| `backend/src/ai/evals/` | The understand and speak test sets, run by hand against OpenAI, one pack a run: `sets.ts` - which pack has which cases, a run's pack and its refusals; `<pack>/` - a pack's own cases; `shared/` - the cases every pack runs (B42) |
| `backend/scripts/ai-replay.ts` | Real calls replayed through the real conversation and brain |

## Tests

| What | Where |
|---|---|
| Every rule above, and every structural fault of A21's calls 86-112 | `policy.test.ts` |
| The brain inside the real conversation, OpenAI faked: the opening without OpenAI; "Hello. Hello." later never the opening; an approved answer word for word, then speak; with nobody free a call back, never a person; a yes put through; a call back said back and booked; a question in a last line not said; on a call to us a name and an email kept as heard before her reply, a yes to the read-back keeping it confirmed without OpenAI; two no's ending; an offer cut off never counted; a voicemail greeting - nothing said; understand failing - the fallback, a goodbye and a call back; an unreadable answer - "say that again"; the record kept and resumed; the early start used, dropped, never asked for a bare yes; the lead hanging up while it runs - nothing decided or carried out | `brain.test.ts` |
| The labels, the prompt, the fast path; every label in the labelled set one OpenAI can write with its pack and its call; on a call to us the three labels with their values, an email and a number as written, a label with no value dropped; how a case's values are marked | `understand.test.ts` |
| The briefs, the code lines, the saved introduction - its tones, the safety check, one question, last; the name and busy notes; on a call to us the persona, the offer never raised, the read-backs | `speak.test.ts` |
| Her greeting on a call to us - the name checked or asked, a hidden number's, her comeback - and her own call's as before; each passes the safety check, and so do read-backs | `instructions.test.ts`, `safety.test.ts` |
| What the lead heard - "heard anyway", nothing heard after the reply all went out | `conversation.test.ts` |
| **The understand test set**: labelled lead lines - A21's and A34's real ones (the lead made John), the old answer test set's, and written ones - each with the acts it must be read as; the pass rate, how often a stop, the wrong person and wanting a person were read right, and the time to the whole answer. By hand, it calls OpenAI | `npm run ai:eval:understand -- <pack>` - `evals/<pack>/understand-cases.json` and `evals/shared/understand-cases.json`, `evals/understand-grade.ts` |
| **The speak test set**: every kind of move, each with what her words must and must not hold, marked as the call says them - tones out, every sentence through the safety check, at the pack's percentage - and the time to her first word; a case may set its own day and record. By hand | `npm run ai:eval:speak -- <pack>` - `evals/<pack>/speak-cases.ts` and `evals/shared/speak-cases.ts`, `evals/speak-grade.ts` |
| **A pack's test sets** (B42): a run names its pack and runs its own cases - those naming its brand, offer, answers or products - and the shared ones, what she does the same on any campaign's call (a stop, the wrong person, checking the line, a voicemail, a call-back time, saying it again; a person or a call back offered, the team busy, a closed day, her last lines), the shared speak cases opening with the pack's own introduction. No pack named, one not compiled in, or one with no cases of its own: refused, saying what is missing - the file to write. A case may be a call to us (`mode: 'intake'`, F14), run with that call's prompt, persona and record, its name, email or number marked against `values`. Antibiotics': 43 speak cases, 24 shared, 8 of them a call to us and 2 her next-day call; 222 understand cases, 55 shared, 22 of them a call to us - the cases before F14 unchanged (`evals/sets.test.ts` holds the counts). Every pack compiled in must have both | `npm run ai:eval:speak -- antibiotics`, `npm run ai:eval:understand -- antibiotics`; `evals/sets.test.ts` - the arguments, the refusals, the shared cases holding nothing of any pack and only labels every pack has, a pack's own naming only its ids |
| **Whole calls replayed**: each real call's lead lines, from a local export never committed (`--real`), said in order to the real conversation and brain against the real OpenAI, Twilio faked; checked for the rules that hold on any call - the opening once at most; an offer to connect never with nobody free, never two replies running; a call back booked only after the reply that said its time back; after two clear no's the call ended, a reply answering a question asked with the no allowed first; never "I don't know", "I can't provide that", nor "connect you" with nobody free | `npm run ai:replay -- --real turns.json --runs 10` |
| The brain end to end: OpenAI's stand-in answers understand with the acts each step scripts and speak with her words; the introduction by code with no OpenAI asked; the time said back before a booking; a call picked up from its kept record | `npm run e2e` |
| The record on a `system` row, kept and read back; refused on another row | `scripts/ai-agent-live-check.ts` |

## Not done

- **On a call to us, a read-back asked twice** - "…, right? Is that correct?" - in about one run in ten of the speak test set, and now and then a tone not on her list, which the relay drops before Twilio (`withTone`): both harmless, left as they are (F14).
- **Lines still misread**, run after run: "Do you sell medication for my dog?" as nothing; "Who is the person available for me to talk on the Monday?" as the customer service number; "What is that?", "how do you know?", "Do you know my time?" - lines that need more than the last few turns. The names of who will call back and the CEO, and "Is it scam?", come and go between runs.
- **Repetitive, not a rule:** an answer asked for several ways is given several times, in new words but repetitive.
- **An offer of her own** - seen once on a real call (A34's call 129), never in the test set: the brief makes it less likely, but the policy cannot see it, and a yes to it is read against her open question. Likewise mentioning who is free when no move said to (call 135).
- **No approved answer says what an antibiotic is:** a confused lead asking gets "a licensed provider decides" - safe, not an explanation.
- **A voicemail's menu taken for an answer** - seen on the robot's script, which B54 removed - is A23's (`ai-agent-tickets/A23-a-voicemail-menu-is-never-put-through.md`); with Seri, a line read as `machine` already gets nothing said.
- **The one-request way** - labels, move and words in one request, 0.83 s - was not built: it is the fallback if the two steps prove too slow.
- **Hosted voice-agent platforms and OpenAI's voice-to-voice models** were not chosen: a second vendor, the transfer, hold line and audit trail rebuilt; no check of each sentence before it is said, and not Aria (`AI-AGENT.md`, section 1).

## Decisions

| Decision | By | Date |
|---|---|---|
| Each reply in three steps: OpenAI understands, tested code decides from a record of the call, OpenAI speaks - after each fix by a rule or a note had made a failure "less often, not never" | Jeel | 2026-11-17 |
| Two models: understand `gpt-5.4-mini` with no reasoning, speak `gpt-4.1-mini`; the slowest tenth about half a second slower than before, accepted for what she does next decided right every time | Jeel | 2026-11-17 |
| Understanding started early on the partial words, with no change to the model or the instructions | Jeel | 2026-11-17 |
| Flux's end of turn at 0.6, and the partial words kept | Jeel | 2026-11-18 |
| Her introduction a saved line, said by code - the one exception, with the approved answers, to her own words | Jeel | 2026-11-18 |
| The one-request brain removed before A34's checklist was through: a rollback is a revert, not a switch | Jeel | 2026-11-19 |
| "Licensed provider" is fine: our reps are licensed, or put the lead through to someone who is | Jeel | 2026-11-21 |
| One offer of the other products after "I don't need it", then a goodbye | Jeel | 2026-11-16 |
| A question asked with a second no is answered first (call 140) | Jeel | 2026-11-22 |

## History

- 2026-12-28 · Only a whole email kept and read back (`emailShaped`): part of one while given, nothing said - the next words read with it; part of one at a read-back, the whole asked again · F46
- 2026-12-28 · Someone else on a number we hold - a no to the name, or another name - is asked their email: the one we hold is not theirs · F44
- 2026-12-28 · The name counted as said is the one the call knows - on a call to us the one taken on it (`firstName`), so a hidden caller's name is said once or twice, not in every reply · F43
- 2026-12-28 · `throughQuestion`: nothing after her first question is said; `whereItStands` names the name taken, a given first name held (`heldName`); the confirm-time step says why it is the only question · F42
- 2026-12-28 · `isWholeNumber` US numbers only; `numberFromWords`: a number as far as the lead's words bear it out · F41
- 2026-12-28 · `withSpelling`: a name spelled out kept as spelled, from the lead's words in `parseActs` · F40
- 2026-12-28 · `isWholeNumber`: part of a number never kept, the whole asked again; understand's `gives_number` a whole number, a part corrected the whole corrected; the grader's `numberNotWhole` · F39
- 2026-12-28 · `whereItStands`: on a call to us the brief says where the call stands; a booking's goodbye names the time booked · F38
- 2026-12-28 · `afterRefusal`: after a refused action she always speaks; the refusal counts for its own turn only · F37
- 2026-12-27 · A hidden caller's number that is someone we hold: `numberHolds` from `whoHas` as it is read back - their name checked, their email not asked · F34
- 2026-12-27 · A date before today is the next to come: "January tenth" said in December is next January's · F33
- 2026-12-27 · The read-back said by code, exactly as kept; a correction of part of the email is the whole email corrected · F32
- 2026-12-27 · The intake on a call we placed (`ours`): its reason "Asked for a person on our call", its brief and context not "they called us" · F31
- 2026-12-27 · `call_back`: the next-day call's record and rules - her own call's, past the opening, a person offered · F27
- 2026-12-27 · Her comeback: a name held not checked again, the time asked first · F23
- 2026-12-27 · On a call to us: someone free - a person offered once, a yes put through · F21
- 2026-12-26 · On a call to us: understand's own first line and three labels with their values, speak's own persona and briefs, the greeting asking the first question; the test sets' cases for it - understand 45 of 45 over three runs, speak 55 of 60 over ten, her own calls' prompts byte for byte as before · F14
- 2026-12-26 · A `save` move yielded as a `detail` event, before her words · F13
- 2026-12-26 · The intake on a call to us: its record, its path through `decide`, the details kept · F12
- 2026-12-26 · `BrainSetup.lead` carries whom she is talking to and what we hold - last name, email, a lead or a list customer - for the intake (F12) · F09
- 2026-12-17 · An opt-out says the bucket's stop line, not the script's; understand failing falls back to a goodbye and a call back; two references pointed at real headings · audit
- 2026-12-02 · OpenAI failing falls back to a goodbye and a call back due now - it said "falls back to the script", which B54 removed; the voicemail's menu was seen on that script · Jeel: no bucket keeps a robot script · B54
- 2026-12-01 · The test sets per pack: a run names its pack, `npm run ai:eval:speak -- antibiotics`; antibiotics' own cases in `evals/antibiotics/`, the ones every pack runs in `evals/shared/` - each case unchanged, every prompt the same byte for byte; a pack with no cases refused · B42
- 2026-12-01 · Safety and the policy read the pack: the one percentage she may say is the call's pack's offer, a no to the product itself its campaign's objection; the ids the code names, `REQUIRED_IDS`, in every pack or the api refuses to start. Safety's verdicts and the policy's decisions for antibiotics the same, 3,591 compared before and after; a percentage read in words to a hundred, "to thirty percent" read as thirty · B39
- 2026-12-01 · Speak and understand read the campaign from the call's pack - the brand, the offer as she says it and as a brief speaks of it, her introduction, the other products, the product a lead may turn down; `OPENING_LINE` gone, the briefs and code lines given the campaign. Every prompt the two build, 2,709 across every move, kind of reply and call, the same byte for byte before and after; the speak test set 163 of 165 (98.8%) over five runs, the understand set 368 of 392 (93.9%) over two · B38
- 2026-11-27 · Written from `AI-AGENT.md` section 12, "The brain: understand, decide, speak", and the brain's parts of section 1, "How a reply is made", to today's code; the call-by-call notes moved to the As built of A21 and A34; the removed one-request brain kept below, as history · D40, D42
- 2026-11-23 · Code left from the first brain (review Q1-Q3): `have_doctor` briefed from its own `approach` - a line in `speak.ts` had been briefed while the file's went unread, and the three other briefs in code could never be reached; `upToQuestion` (`sentences.ts`) and `hasTone` (`tone.ts`) removed, used by tests only; `safety.test.ts` checks every line said by code instead of the old brain's lines; the week and the clock one copy - `WEEKDAYS`, `weekdayOfIndex`, `indexOfWeekday`, `formatClock` in `core/auto-dial.ts`, `dateAfter` in `callback-time.ts` (the days had been listed five times in two orders). Nothing she says changed · `docs/REVIEW-2026-11-22.md`
- 2026-11-23 · The docs read again (review R1-R9): the record is not "never a word said"; `understood` is `early` too; who is there is read before understand, not beside it as designed; the brain says `quiet` for a silence it chose, so `ai_relay.empty_reply` warns only of a reply that should have had words · `docs/REVIEW-2026-11-22.md`
- 2026-11-22 · What the record counts as said (review M1-M8): nothing heard of a reply all sent - its first sentence counts only if it went out two seconds or more before; a sentence replaced by the specialist line - the line's question counted, not the moves decided (a "yes" to "Would you like me to connect you?" had got "anything else?"); who is there on a refused action's retry read from the lead's last turn, not as nobody; the time said back talked over before the time - asked but unheard; "I'm busy" at the greeting - a call back, not the opening; the lead hanging up mid-reply - its sentences kept; "USD", "euros", `€` and `£` prices; resuming past "One moment...", "are you still there?" and a reply nothing of which was heard. The replay's two-no rule changed after it failed every run of call 140, which A34 heard as right. None heard on a real phone; the replays of A34's 25 calls, three times each, 75 of 75 · `docs/REVIEW-2026-11-22.md`
- 2026-11-22 · A reply stopped stops everything after it (review H5): the lead hanging up, or saying more, while understanding started early still ran had left the brain deciding, keeping a record and - for an opt-out - carrying the action out on a call already closed · `docs/REVIEW-2026-11-22.md`
- 2026-11-22 · A confused lead (A34's calls 136 and 137): "heard anyway"; a no with a question not a clear no; `repeat` and `say_again`; `which_next` for several questions at once; "everyone is busy" said once · A34
- 2026-11-21 · Her open question come back to once every three replies, and the offer not brought up otherwise (call 135, the offer in five of seven replies); after a health answer the person or call back offered first (call 130); nothing offered or thanked after an approved answer (call 129); the link for "I want to look myself", a no to "what time?" a no, the name once after the greeting (call 127) · A34
- 2026-11-19 · The one-request brain, kept beside the new one for a rollback since A30, removed at Jeel's word after calls 113-122: `openAiModel` - her whole instructions and the five actions as tools in one streamed request; the actions as OpenAI tools (`ACTION_TOOLS`) and an action written in brackets taken all the same (`writtenAction`, `ai_relay.written_action`); `buildInstructions` and its snapshot; the notes after the lead's turns - `NO_REPEAT_NOTE`, `NO_REPEAT_NOBODY_NOTE`, `NOBODY_NOTE`, `openQuestionNote` (`leadTurn`); the instructions as the call's first message; the relay's `model` dependency; `PROMPT_CACHE_KEY`; the answer test set (`npm run ai:eval` - its runner, cases and grader in `evals/`) and the bake-off (`npm run ai:bakeoff`). `npm run e2e` moved to the new brain. Kept because the new brain goes through them: the stop check, every sentence checked, the limits, the voicemail verdict, `toHandoff` as a guard, the wrap-up note as a marker, the note of who is there, `callPart` · A34
- 2026-11-18 · Her introduction saved (`OPENING_LINE`): after a bare "Yes." she had waited 1.1-2.0 s for speak to write much the same line on every call (calls 118, 119); said 12-16 ms after the words from call 120 · A34
- 2026-11-18 · Speak reads what code said of a reply as her own words: before, after the approved answer she answered the question again her own way - "I can't give exact prices" (call 119), "I can't share those here" (call 120), "we ship nationwide, including Texas" (calls 118, 119) · A29, A34
- 2026-11-18 · A day said alone asked for a time only if it has one (call 122: "Sunday" asked "what time on Sunday?", then refused once a time came) · A34
- 2026-11-18 · `eotThreshold` 0.6 kept after call 119; the head start measured on call 118 - it works but gains little · A33
- 2026-11-17 · A reply heard mostly counts whole, and the opening once any of it was heard: cut off at "Is that something you'd", it had counted as never said and was said three times (call 114) · A34
- 2026-11-17 · Built and measured, each on its own first: decide (A27); understand, 94.5% on the labelled lines (A28); speak, 97.6% over 21 kinds of reply, and "I can't provide that" made a safety-check replacement (`cant_answer`, A29); the brain on the call behind the same `SeriModel`, the one-request brain kept for a rollback (A30); the record of each reply and resume from it, migration 024 (A31); the real calls replayed, 238 of 240 holding every rule (A32); understanding started early (A33) · A27-A33
- 2026-11-17 · Measured, then decided: two steps, understand `gpt-5.4-mini` and speak `gpt-4.1-mini`; read from Twilio's docs that Smart Turn Detection does not apply with Flux · A24
- 2026-11-17 · Designed after A21's call 112. One OpenAI request had made each reply, from one long prompt - every rule, objection, approved answer and product - and the call so far, working out at once what the lead meant, where the call was, what to do and what to say. On calls 86-112 it went wrong in the same few ways, all from working out where the call was: the opening said again two and a half minutes in (112); an offer to connect in 7 of 9 replies (90); a call back at a time she picked herself (92), and on a Saturday (93); offers after two clear no's (99); "Not right now" taken as asking for a person (103); "Let me connect you" with nobody free (111, 112). Each fix had been a rule or a note with the lead's turn, each moving its failure "less often, not never" - 9 of 12, 11 of 12 - while the notes piled up and began to pull against each other · A24-A34
