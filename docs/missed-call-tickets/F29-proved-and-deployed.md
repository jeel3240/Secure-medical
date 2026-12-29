# F29 · Proved on the dev number, and the deploy

**Goal:** Every path of the phase is walked on a real phone on the dev number, and
the deploy's runbook is written and run, with the first real calls on production
watched.

**Why:** Each phase ends proved on a real call, not only in tests - Phase 10's E07.
These calls involve Twilio, the relay and OpenAI together, which tests stand in for.

**Depends on:** F01-F28, F30-F48 · **Size:** S · **Status:** In progress - the end-to-end script and the walk's helper done 2026-12-27; the walk, steps 1-12, 2026-12-27 and 28; on `main` 2026-12-29 (PR #45); the deploy is Jeel's · **Deploy note:** the
production runbook below.

## Build

- The walk, on the dev number (480) 530-8582 with the dev TwiML App - never
  production's number on a laptop (`TWILIO-SETUP.md`, "Before you start"):
  - a call to us with nobody free - Seri answers, takes a name, an email and a time;
    the lead page shows what she heard; the queue shows "Wants a call" with the
    time;
  - rung 20 seconds, nobody picks up - Seri; the agent who let it ring is switched
    off;
  - an agent comes free mid-call - the offer, the transfer;
  - a list customer presses 1, nobody free - Seri; the card shows the time;
  - Seri's own transfer nobody took - she comes back;
  - a hidden number - she asks for one;
  - a hang-up before a time - the next-day call (made due by the clock stood in),
    "yesterday", the transfer; no answer - the voicemail with the day;
  - Seri off - a new caller missed: the line, no text; an SMS lead: the text.
- `docs/DEPLOY.md`, "Phase 11's deploy": the order, the migrations, what to watch.

## Done when

- [ ] Each step of the walk seen, written under *As built*.
- [x] `npm run e2e` with every path - 314 checks, 2026-12-27.
- [x] `docs/DEPLOY.md`, "Phase 11's deploy", written - 2026-12-27.
- [ ] The first calls on production after Jeel's deploy seen.

## Tests

The walk and the e2e.

## Docs to update in the same commit

- `docs/DEPLOY.md`, `docs/TESTING.md`, `docs/MISSED-CALLS.md` Status, this tracker.

## Not in this ticket

Any fix the walk finds: a ticket of its own.

## As built

So far, 2026-12-27:

- **The end-to-end script, every path.** Three paths had no step: 29g, the next-day
  call reaching a machine - Uma rings again, hangs up on Seri, and the next calling
  day's call gets the next-day voicemail with the day and our number, no name held so
  none said, one try; 29h, a hidden number (`anonymous`) - Seri asks for the best
  number, it names nobody until she reads it back and it is confirmed, then a lead
  made with it, called in, call permission only, her name and a time booked, never
  texted; 29i, an agent come free - Vic talks to Seri with nobody free, Maya comes
  free, the brief asks for the connect offer in place of the email, his yes rings
  Maya with its end back to Seri, Maya takes him: answered, transferred, no callback.
  314 checks, every one passing.
- **`npm run dev:call-back -- <phone>`** (`backend/scripts/dev-call-back.ts`): the
  next-day call placed now - the clock stood in, every other rule the dialler's - so
  the walk needs no wait. Tried on the laptop: the usage line, a number off
  `AUTO_CALL_TEST_NUMBERS` refused, a test number with nobody due refused, nothing
  placed.
- **F30**, found writing the runbook: what the old code takes in between `migrate`
  and `up` had no grant for good; the worker now writes them by itself. Built and
  merged before the runbook named it.
- **The runbook**, `docs/DEPLOY.md`, "Phase 11's deploy": no setting and no
  `twilio:configure`; 057-066 in order, each safe for the old code's minute; what
  changes from `up`, to tell the agents; the logs, one test call to Seri and one
  hang-up for the next-day call; what to watch; Seri stopped by antibiotics' Calls
  switch.
- **The walk, 2026-12-27, steps 1-8** - Jeel's phone on the dev number, the laptop
  on a quick tunnel, the dev number pointed at it (`twilio-configure`, run from the
  laptop after its dry run), Arizona time:
  1. A list customer pressing 1, nobody free: Seri took it, the email corrected and
     confirmed, a new version of their details, a time booked; the Missed calls card
     first with it; the list's tries ended. Found: "Thanks for calling" on our own
     call, "Called us" as its reason - F31.
  2. The phone made a lead from EZ Texting on the laptop: the account held the
     contact with source `OUTBOUND` - the poller reads only `WebInterface` - so the
     lead was written as the dev scripts write one; the opener retry texted its first
     question, the walk's own set-up leaving `expires_at` unset.
  3. A call to us, nobody free: Seri at once, the name checked, an email, a time
     booked; no text. Found: the read-back said "dot com" while "dot month" was kept
     and confirmed - F32; "January tenth" read as last January - F33.
  4. Rung 20 seconds, nobody picked up: to Seri, the agent switched off
     (`missed_ring`); the caller hung up as she began. 36 seconds from dialling to
     her - the notice, then the ring.
  5. The next-day call (`dev:call-back`): "Hi Jeel, this is Seri from eDrugstore. We
     see you called us on Sunday. Can I connect you to an agent?" - yes, rung,
     taken: answered, transferred.
  6. An agent come free mid-call: the offer in place of her next question, the yes
     rung to the lead's own agent alone, taken.
  7. The next-day call declined to voicemail: a machine, `voicemail_left`; the
     message word for word, the day and our number, no time.
  8. A hidden number (`*67`): the number asked, read back digit by digit, the call
     named to the lead; a time booked; a different name heard not saved over the
     one held. Found: the name and email we held asked again - F34.

  Also found: `call.finished` logged Twilio's word, not the outcome saved - F35.
  F31-F35 built and merged the same day.
- 2026-12-28, on a new tunnel (the first had expired):
  9. A hidden number that is the lead's (F34), three calls. 1750: the number read
     back and confirmed, the lead found - name to check, email held - but Taking
     calls was on, so the offer came first; the transfer rang out and she came back
     (a hidden caller always goes to Seri first, F24). 1752, Taking calls still on:
     the caller's words came through in pieces over her read-back; a fragment changed
     the number, "three five seven two" was kept and confirmed as the whole number
     (F39, F41); she thanked them for confirming a number not confirmed (F38); a name
     spelled was kept as heard (F40); the time named first, agreed, then the details
     - the booking refused at the end (F36), "today" said for tomorrow at 12 (F38),
     and every word after the refusal met with silence until they hung up (F37). The
     email corrected by parts was right (F32).

  F36-F41 built and merged the same day. Jeel: Seri fixed with context - the goal and
  where the call stands - not scripted lines (F38).

  9 again, Taking calls off for everyone. 1753: her greeting stopped at "Thanks for
  calling eDrugstore" by her own voice heard back as the caller's - they were on
  speaker and had said nothing - and she answered it; they hung up (F42, "Not in this
  ticket"). 1754: the
  number read back by code and confirmed, "Am I speaking with Jeel?" - yes - and no
  email asked (F34, F38); the time said back with "any other questions?" after it, the
  "No" dropping the time; "ten" misheard as "Payne" and the caller called Payne (F42);
  then the time said back alone, agreed, and booked for tomorrow at 10 AM - the
  goodbye naming it (F36, F38).

  F42 built and merged the same day.

  9 a third time, on F42's code (1755): "620" heard as "624" in the first read-back,
  corrected and read back right; "Am I speaking with Jeel?", no email asked; noise
  ("n n") asked again; the time said back alone - F42 cut what she wrote after her
  check of the name (`ai_brain.after_question`) - agreed and booked for tomorrow at
  10 AM, the goodbye naming it. Found: "Jeel" in four replies running - F43.

  F43 built and merged the same day.
  10. A hidden number (1756), 480-555-0142 - a fake list customer's on the laptop, so
     not nobody's. "Zero one four two" first: part of a number, the whole asked for
     (F39, F41); the whole read back by code and confirmed; "Am I speaking with
     Jessica?" - "No. It's Ben." - Ben kept, then straight to the time: the email we
     hold for her taken as his, and the one he gave let go - F44. The time said back
     alone, agreed, booked to her list record.

  F44 built and merged the same day.

  Then 1757-1761: each cut off in her greeting by her own voice heard back, the caller
  on speaker ("Thanks for calling.", "Indy right now" for "busy right now"). 1762, the
  phone at the ear: 928-555-0186, nobody's - read back and confirmed; the name and the
  email asked; "ban at example dot net" corrected to "It's a b e n at example dot com"
  and read back whole - "a b e n", the "a" heard as a letter, and confirmed so; the time
  garbled twice ("Ten year return at eleven"), asked again, then "January tenth at
  eleven" said back as Sunday, January 10, the next one (F33), and booked - a new
  lead. Most of the walk's trouble was hearing, not understanding - F45.

  F45 built and merged the same day.

  F45 heard (1763), on speaker: her greeting not cut off; "January tenth at eleven"
  heard right the first time; Ben, a lead since 1762, checked by name, his email not
  asked; booked for Sunday, January 10 at 11 AM - Sunday a calling day only because the
  laptop's hours were opened to every day for the walk, put back after this call to
  Monday to Friday, 11 to 5.
  11. Seri's own call (1764), to a fresh test lead holding the walker's number
     (`dev:auto-call --again`), Walk Test taking calls: "Would you like to hear more?"
     - yes; her offer of a specialist - yes; the transfer rang the browser and was let
     ring out; she came back - "Sorry, nobody could pick up just now" - and asked the
     time first (F23, F31); "tomorrow at noon" said back and agreed, then the email
     asked (F36); booked for tomorrow at 12 PM, the reason "Asked for a person on our
     call; nobody was free - wants a call back." Walk Test's switch stayed on: only a
     call to us rung out switches an agent off (F06). Found: a pause after the part of
     the email before the @, and that part read back as the email, the rest joined to it
     with two letters lost - a correction by parts put it right (F32) - F46.

  F46 built and merged the same day.
  12. Antibiotics' Calls off (1765), nobody taking calls, from the lead holding the
     walker's number: the line, not Seri, and the missed-call text to the SMS lead;
     Calls back on. Found, with Jeel: one bucket's switch silenced Seri for every
     caller - a new caller and a hidden number go to the first bucket, a list
     customer to their list's, antibiotics for all - F47: she answers whatever the
     switch, which stops her outgoing calls only.

  F47 built and merged the same day.

  F47 heard (1766), step 12 again: antibiotics' Calls off, nobody taking calls, from the
  lead holding the walker's number - Seri at once (`call.incoming` to `seri`, intake),
  not the line; the name and the email held, so straight to the time; the time said
  back alone and agreed; booked for the next day at 11 AM, after hours ("Called us;
  nobody was free - wants a call back."); no text sent; Calls back on.
- Not walked: a new caller missed with Seri off - the line, no text. Since F47 only
  `AUTO_CALLS` off or no key turns her off for a call to us; the live checks cover it.
  The missed-call text of step 12 (1765) was sent (`sms.sent`) and reached the
  walker's phone - "eDrugstore: Sorry we missed your call. A team member will call you
  back shortly."
- F48, built after the walk, 2026-12-28: not heard on a phone - its unit tests, the
  live checks and the end-to-end script prove it; `npm run dev:call-back` places one.
- Merged into `main` 2026-12-29 (PR #45), F01-F48 with it.
- Still to do: the deploy - Jeel's.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
