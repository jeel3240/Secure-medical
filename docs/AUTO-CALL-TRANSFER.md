# Who takes the robot's "yes"

Who is free to take a call, the "Taking calls" switch, how a "yes" on the robot's
call is put through to a person, the hold line when nobody can take it yet, the ring
to the next person who comes free, and a lead calling back. Part of the robot's call
- [`AUTO-CALLS.md`](AUTO-CALLS.md) is who is called and how a call is placed;
[`AI-AGENT.md`](AI-AGENT.md) what the call says - Seri's. Who is free is
`backend/src/db/presence.ts` with `frontend/src/lib/presence.ts`; the switch is
`backend/src/api/taking-calls.ts` and `frontend/src/layout/TakingCalls.tsx`; the
transfer and the hold line are pure rules in `backend/src/core/call-script.ts`,
carried out by `/auto/ai-after`, `/auto/list-key` (a list customer's 1,
`planListYes`), `/auto/claim`, `/auto/after`, `/auto/hold` and `/auto/offer` in
`backend/src/api/twilio-webhooks.ts`, with the hold watcher in
`backend/src/api/hold-watch.ts`.

## How it works

### Who is free

**Free** means: the "Taking calls" switch is on, the app is open (the browser tells
the server every 30 seconds; silent for 2 minutes is gone), and not on a call or with
an after-call note open.

**Free, in one place** - `FREE_SQL` in `db/presence.ts`: an active account, the
switch on, the browser able to ring (`RINGABLE_SQL`), and no call of theirs still
going (`ON_A_CALL_SQL`) - checked on the server too, so a call counts the moment it
starts, not at the browser's next word. "Still going" is a call of theirs with no
outcome, started in the last 2 hours (`CALL_UNDER_WAY_HOURS`, the window a missed
call's "under way" uses): a ring for an incoming call to one agent counts, while a
call back ringing everyone free and an automated call nobody has taken keep nobody
busy until someone takes them - the people rung are kept out by their own browsers
saying busy. A ring to one agent that runs out and goes to Seri lets them go of it
(F20, `INCOMING-CALLS.md`, "Who rings"): `agent_id` cleared, so they are free again
at once - though switched off for letting it ring out (F06). A list customer's call is a call like any: a rep who took one is on it,
and not free (`CALL-LISTS.md`, C05). A call whose end Twilio never reported stops counting after those 2
hours, and is ended from Twilio's own record 15 minutes on (`api/left-open.ts`,
`closeFromTwilio` - `TWILIO.md`, "Calls whose end never came"). Nor is anyone free
whom a lead on hold is ringing now (a live `call_offers` row): a transfer could
otherwise ring them in the seconds before their browser said busy, the browser would
decline one of the two, and a declined offer shuts them out of that held lead. A
small index of the calls still going (`calls_under_way_by_agent`, migration 017)
keeps it instant.

`freePeople` lists them, lowest ids first. A transfer rings them, at most ten ("The
transfer"); a lead on hold rings one of them ("The next person who comes free gets
the waiting lead"); a lead calling back whom nobody owns rings them, at most ten ("A
lead calling back") - as does someone we do not know, made a lead as they ring, and a
call-list customer calling back (`PAY-PER-CALL.md`); and the robot counts them for how many calls it places
(`AUTO-CALLS.md`, "Traffic"). A deactivated account is never free, whatever its
switch says.

### The "Taking calls" switch

A switch in the app bar, next to the user menu, for everyone - agent or superadmin.
**The switch decides who is rung, not the role**: a superadmin who works leads
switches it on; one who does not leaves it off and is never rung for a transfer.

- Off at every sign-in; the person turns it on. Signing out turns it off. Signing in
  turns it off even if another browser left it on: the person chooses again, and
  that other browser shows "off" within half a minute.
- **Letting a transfer ring out turns it off**, with a short notice: "Missed a
  transfer · Taking calls off" - below.
- Every change is recorded in the activity log.

`users.taking_calls`, off for everyone to begin with (migration 017);
`POST /api/calls/taking-calls`; `layout/TakingCalls.tsx` in the app bar, beside the
user menu - a small switch that turns green when on. Each change is a
`calls.availability_changed` row, with `on` and `why`: `by_hand`, `sign_in` or
`sign_out` (`api/taking-calls.ts`), and only when it really changed - signing in with
it already off records nothing.

- **Shown, and accepted, only while automated calls are on** - `AUTO_CALLS`
  (`ENVIRONMENT.md`) and calling set up (`api/index.ts`). Off, the route refuses
  (`auto_calls_off`) and the app bar has no switch. `GET /api/calls/config` tells the
  browser (`autoCalls`).
- **It flips once the server has it.** A switch that showed "on" before it was saved
  could leave someone believing they will be rung when they will not. A failure
  leaves it where it was, and says so on hover.
- **Every browser learns the switch** from the answer to its 30-second report
  ("The app is open").

### Letting a transfer ring out turns it off

A desk left with the switch on stops being rung after one missed transfer - or one
missed call to us (F06, below): one caller is affected, not every caller until they
return. It only happens to someone who was free when rung; someone on a call is
never rung, so a call never turns it off.

It is decided when the ringing is over (`/auto/after`, `rangOut` in
`core/call-script.ts`), never from one person's ring on its own: Twilio reports a
ring cut short by someone else answering exactly as one that ran its course -
`no-answer`, SIP 487, both.

- **Someone took it, or the lead hung up while it rang**: nobody's switch changes -
  the ring was not left to run out.
- **It ran out**: the lead's own agent rung alone is switched off. With several rung,
  Twilio is asked how each person's ring ended - the transfer's rings are the
  automated call's child calls (`transferRings` in `integrations/twilio-calls.ts`) -
  and only those whose own ring ran out (`no-answer`) are switched off, never who
  declined (`busy`) - and for someone rung more than once on one call, their latest
  ring. Not answered by Twilio: nobody (`auto_call.rings_unread`).
- **Only if still on, the account active, and not on a call by now**
  (`switchOffAfterMissedRing` in `db/presence.ts`) - someone who started a call of
  their own while it rang keeps it on. The browser's word is not asked: the ring
  itself made it busy.
- **One statement with its record**: `calls.availability_changed`, `on: false`,
  `why: missed_transfer` - or `missed_ring` for a call to us - and the `callId` - the
  system's doing, so no actor; the person is its subject.
- **Why it is so is kept with it**: `users.taking_calls_why` - `by_hand`, `sign_in`,
  `sign_out`, `missed_transfer` or `missed_ring` - written on every write of the
  switch. Sign-in always writes `sign_in`, so yesterday's missed ring is never shown
  today.
- **The screen learns it from the browser's 30-second report**:
  `POST /api/calls/ringable` answers with the switch and why (`setRingable`); the
  browser takes it into the signed-in user's `takingCalls` and `takingCallsWhy`
  (`lib/taking-calls.ts`), unless a switch made in that browser crossed that report -
  the switch's own answer is newer. The app bar then shows "Missed a transfer ·
  Taking calls off" - or "Missed a call · Taking calls off" - beside the switch, in
  the app's warning colour, until it is switched on again - also after a reload. It
  shows within about ten seconds.
- A deactivated account is never free; signing in again after reactivation turns it
  off.
- **A call to us let ring out does the same** (F06): `/incoming/after`, once the
  lead has heard the line - a ring to one agent that ran out (`no-answer`) switches
  that agent off; a ring to everyone is asked of Twilio, the call's child calls
  (`incomingRings`), each agent by their latest ring, as for a transfer; nobody when
  the caller hung up while it rang, or when someone accepted, or when Twilio cannot
  say (`call.rings_unread`). Logged `call.ring_missed`.

### The app is open

`db/presence.ts` on the server, `lib/presence.ts` and `lib/calling.ts` in the
browser. Each signed-in browser where calling is set up tells the server, every 30
seconds and at once when it changes, whether it can take a call now: registered with
Twilio, and nothing on its screen keeping the person busy - a call being placed or
live, a lead ringing, or a finished call's note box still open (`occupiesAgent`,
`incomingOccupiesAgent`). The server keeps the word for two minutes
(`users.ringable_until`, `RINGABLE_SECONDS`), so a browser that closes, loses its
connection or sleeps stops counting by itself.

- **"Not available" is said, not left out**: the moment a call or a ring starts, and
  while Twilio cannot be reached. The server knows at once, or within half a minute,
  rather than in two minutes.
- The reports go one after another, each reading the screen as it is sent, so an
  older "available" can never land after a newer "busy".
- **Ending a session clears it at once**: signing out, being deactivated, a password
  change (`db/users.ts`, where every session ends). A deactivated account can never
  be made ringable.
- Leaving the app's pages without signing out - the Change password page - stops the
  browser ringing at once, and lapses on the server within two minutes, as a closed
  tab does.
- Not in the activity log: it is the present moment, overwritten every half minute
  (`AUDIT.md`).
- **Two tabs** of one person each speak for themselves, and the last word wins: a
  note box open in one tab while the other says "available" is not seen. "Not on a
  call", checked on the server, covers a call under way in either.

**In the browser.** Busy is `lib/presence.ts`, a small register that knows nothing
about calls: the lead's call (`useLeadCall`, by `useBusyWhile`) and the incoming call
(`lib/incoming-call.ts`, by a store subscription) each mark it under their own name,
and clear it when they end - or when the page goes. What counts as busy is pure:
`occupiesAgent` in `lib/call-state.ts` - placed, live, or ended with the note box
open; a failure is only a message - and `incomingOccupiesAgent` in
`lib/incoming-state.ts` - ringing too; a missed call is only a notice. The report
(`lib/calling.ts`, `POST /api/calls/ringable`) goes with each 30-second registration
check and at once on a change of busy, each with a ten-second limit (`postRingable`,
`api/calls.ts`), so one stuck request cannot hold back the rest. Nothing is said when
listening stops: the sign-out has already cleared it on the server.

**The switch in the app bar** (`layout/TakingCalls.tsx`, before the user menu) is a
small `role="switch"`, muted when off and the green of a live call when on
(`--color-call-live`, `styles/shell.css`). It is shown only when
`GET /api/calls/config` says calling is set up and `autoCalls` is on - unknown is
hidden - and that is asked again every 15 seconds until it answers
(`CONFIG_RETRY_MS`). Its state is the signed-in user's `takingCalls`, from the
sign-in store, so it needs no fetch of its own and a reload shows what the server
holds. A click saves first and flips after, disabled meanwhile. The "Missed a
transfer · Taking calls off" notice is amber on the navy bar
(`.taking-calls__notice`, `role="status"`).

### From Seri on a call to us

Her yes on a call to us (F21, `MISSED-CALLS.md`) is not the robot's transfer: a call
to us has no hold line and no voicemail verdict. `/incoming/seri-after` with her
`transfer_to_agent` rings the lead's own agent alone if they are free, else
everyone free, at most ten - a list customer, everyone free - each through
`/incoming/claim`, so whoever accepts takes the call and the lead
(`takeIncomingCall`), as on a ring to everyone free (`ringEveryoneTwiml`,
`ringListCallBackTwiml`, with the recording notice first). The ring's end is
`/incoming/seri-back?call=<id>`:

| How the ring ended | What follows |
|---|---|
| Accepted and talked | `transferred`, then the call ended answered with the ring's talk time |
| Nobody took it, the caller there | Her comeback on the call (`seriTwiml` with `back`, F10) - once |
| Nobody took it, her comeback used | "Sorry, nobody could pick up just now. Someone from our team will call you back. Have a great day!" - `transfer_missed`, a callback due now, nobody's, booked first; the call ended missed |
| The caller hung up while it rang | `transfer_missed`, the call ended missed |
| Nobody free by the yes | As nobody taking it, at once |

Whoever let it ring out is switched off after the answer, as for any ring to
everyone (F06). `transferContext` reads a call to us's party as it does an
automated call's.

### Nobody took her yes: Seri comes back

On Seri's own call (F23, `MISSED-CALLS.md`), a lead's yes nobody took - the ring run
out with nobody else to ring, the hold over with nobody, or nobody to ring and nobody
coming at the yes - brings her back on the line instead of the busy line, when she
can take a call for its bucket (`seriComesBack`, `db/auto-calls.ts`): the call marked
hers (`seri_ready_at`, so the hold is over for it, as F22's), `call.to_seri` with
`via: 'transfer'`, and her comeback in `intake` (`seriTwiml` with `back`): "Sorry,
nobody could pick up just now - I'll take a few details so someone can call you
back. When would be a good time for someone to call you back?" - the name she
checked on the call not checked again. Her end is `/auto/ai-after`, as her first
part's. A time booked is `callback_booked`, with her callback; nothing booked - the
lead hangs up on her, or before she is back - is `transfer_missed` at the call's end
(`settleAutomatedCall`: her transfer taken by nobody), so "Wants a call" still puts
them first. Once: a second yes nobody takes is the busy line. She cannot - automated
calls without her, no key, no pack, her health; never her bucket's Calls switch, the
call already going (F47) - and it is the busy line, as
before. Twilio asking again gets the same answer, recorded once. A list customer's
1 is F22's (`CALL-LISTS.md`).

### The transfer

A "yes" - Seri's `transfer_to_agent`, after her own "Great, connecting you now." -
is put through to a person by `/auto/ai-after` (`planYes`, `yesTwiml`; `AI-AGENT.md`,
section 3); the rules are pure, `planTransfer` and `planAfterHolder` in
`core/call-script.ts`. The ring reads "Transfer · said yes" (`INCOMING-CALLS.md`); the
lead and who holds them are `transferContext`'s, and the ring after the lead's own
agent let it ring out shows the same.

**A list customer's 1** (`CALL-LISTS.md`, C13, C14) is put through the same way - by
`/auto/list-key` (`planListYes`) - on
the same data: `transferContext` says which party the call is for - `kind: 'lead'`,
the lead and who holds them, or `kind: 'list'`, the customer, their list, and
nobody holding them. Taking it (`takeTransfer`) makes the call the rep's and
`transferred`, ends an offer from hold `taken`, and records `call.transferred`
naming the list customer - with no claim, since a list customer is never a lead.
The call's lines - hold, busy, voice - are its list's bucket's (`loadCallLines`).
While its 1 rings a transfer it counts as ringing, as Seri's "yes" does
(`TRANSFER_RINGING_SQL`). Its result and its key are kept under the call's lock,
after Twilio's verdict is read (`listCallResult`), so a voicemail and a 1 at the
same moment never both act. The webhooks take either party (C14): `/auto/claim`,
`/auto/after`, `/auto/hold` and `/auto/offer` read the party from
`transferContext`, and the ring - `transferTwiml`, given the party - carries the
customer's first name and list, `reason=list` (`INCOMING-CALLS.md`, "A ring that
goes to several people"). Nobody taking it, it goes to the hold line or the busy
line and `transfer_missed`, as a lead's; nobody holds a list customer, so no one is
rung alone first.

1. **Who can take it is read at that moment**: everyone free (`freePeople`) and who
   holds the lead (`transferContext`). A machine's verdict that is acted on hands the
   call to the voicemail message, and nothing after it is carried out; one the call
   ignores is a person's, whose yes rings (`AUTO-CALLS.md`, "Voicemail").
   - **The lead's own agent is free**: the recording notice, then they ring
     **alone** for `auto_call_ring_seconds`. Not free - on a call, away, or the
     switch off - they are not waited for: everyone free rings at once, below.
   - **Nobody free**: on hold while someone is on a call or writing its note ("The
     hold line"); otherwise the busy line - `transfer_missed`, saved as the call's
     result.
   - **Otherwise**: the recording notice, then everyone free rung
     together (`transferTwiml`) - at most 10, Twilio's limit in one `<Dial>`
     (`MAX_RUNG_AT_ONCE`) - for `auto_call_ring_seconds` (25; read on every transfer
     by `readRingSeconds`, and 25 when it is missing or not 5-60).

   Each ring carries the lead and marks itself a transfer - `ring=group`,
   `reason=transfer` - so the browsers show it as one
   (`INCOMING-CALLS.md`, "A ring that goes to several people"). The lead's own agent,
   rung alone, gets `ring=group` too: the ring goes on without them if they do not
   take it, so their browser treats it as any shared ring - it clears with no "Missed
   call", and is declined while they are busy. No report per person: the end is the
   call's own.
2. **The first to accept is connected**; Twilio stops ringing the rest. Before
   connecting them it runs `/auto/claim` on their leg: who they are is `To`, our own
   signed browser name; the call is `ParentCallSid`, matched to the row
   (`linkAutomatedCall`). `takeTransfer` (`db/auto-calls.ts`), built on
   `takeCallWithLead` (`db/claims.ts`) - one transaction with both rows locked, shared
   with a call back that rang everyone free:
   - the call becomes theirs and `transferred` - from then on it counts as a person's
     work: Working, a missed call returned;
   - **the lead becomes theirs, taken from anyone who held it** - a lead who said yes
     goes to whoever answered. `lead.picked_up` records it with `via: transfer`, the
     call, and `tookOverFrom`;
   - `call.transferred` records taking the transfer, once per call, whoever held the
     lead - written whichever arrives first, Twilio's `/auto/claim` or the browser's
     own pick-up of the lead as it accepts (`lib/incoming-call.ts`, `claimLead`).

   Refused - another person has the call, the account was deactivated while it rang,
   no such call, or the call over or taken by the voicemail message (an accept that
   waited on the call's lock while `actOnVerdict` replaced it; the other order, the
   accept first, is `onVerdict`'s, which carries on) - their leg is hung up before it
   is connected. A database error after they accepted still connects them: the lead
   is waiting for a person, and the error is logged (`auto_call.claim_failed`).
3. **When the ringing is over**, Twilio asks `/auto/after` with how it went
   (`DialCallStatus`). `completed` is taken only when the call is someone's
   (`transferTakenBy`): Twilio says `completed` once an accept was answered, even
   when `/auto/claim` refused it and hung that leg up, and such a ring ends as one
   nobody took (`auto_call.ring_not_taken`). The address names who was rung: the
   lead's own agent alone (`holder`), or everyone (`rung`). Taken - they talked, nothing more to
   say. The lead's own agent let it ring out, or declined: **everyone else free rings
   at once** (`planAfterHolder`) - not them, with nothing said, since the lead has
   been listening to it ring and has heard the notice. Nobody else free, or nobody
   accepted: on hold while someone is on a call or writing its note ("The hold
   line"); otherwise `missTransfer` - `transfer_missed`, unless the call already has
   a result - and the busy line. The lead hung up while it rang
   (`CallStatus=completed`): nobody further is rung, `transfer_missed`. An agent
   calls them back: the queue puts them first, as Wants a call (`QUEUE.md`).
4. **Recorded from the moment a person answers**, both sides apart, as every call is:
   the lead on channel 1, the person on channel 2 - so the transcript says who said
   what (`core/transcripts.ts`).

Whoever let it ring out has their switch turned off once the ringing is over
("Letting a transfer ring out turns it off").

**What Twilio and the browsers do**, as real transfers showed:

- One browser declining leaves the others ringing. The Decline button and a busy
  browser's automatic decline are the same request to Twilio (`call.reject()`).
  Reloading the window that is ringing declines it too - Twilio reports `busy` - and
  the transfer goes on to the others.
- Accepting with no microphone turns the ring down: Accept shows an error and Twilio
  counts the ring `busy`, so the transfer goes on and that person's switch stays on.
  A microphone plugged in afterwards is seen after a reload.
- A finished transfer leaves its note box open, as every call does, and the browser
  counts as busy - not rung for the next transfer - until the note is saved or
  skipped.
- When nobody takes it, the busy line comes about 44 seconds after the lead's "yes":
  about 19 for the reply and the recording notice, then the 25 of ringing.

### The hold line

A "yes" nobody can take now - nobody free to ring, or nobody took the ring - waits on
hold while someone who takes transfers is on a call, or has just finished one and is
writing its note, and so will be free soon; otherwise the busy line at once. The
rules are pure, in `core/call-script.ts`: `planNobodyTook`, `holdGoesOn`,
`placeLine`, `pickOffer`.

1. **On hold** (`/auto/ai-after`, `/auto/list-key` or `/auto/after`): the bucket's `hold_body` (B53) - "All our agents are on other calls. Please stay on
   the line." - and on to `/auto/hold`. A yes put on hold before any ring also hears
   the recording notice here: whoever takes them later is recorded from the moment
   they answer, and the ring from hold says nothing. The call's `held_at` is set, the
   first time only, with its `call.held` record (`holdCall`).
2. **Waiting** (`/auto/hold`): the lead's place in the bucket's words - "You are
   next." (`hold_next_body`), "You are number 2 in line." (`hold_place_body`); first on
   hold, first in line, among every call waiting (`holdState`) - then a track of hold
   music, then back to `/auto/hold`.
3. **Someone comes free**: the lead who has waited longest rings them alone (below).
4. **Each time** `/auto/hold` is asked: someone is still coming for the lead
   (`someoneComing`, below) and the lead has waited less than
   `auto_call_hold_max_minutes` (10) - the place again and the next track. The hold
   page's address counts the tracks (`track`, `holdTrackIndex`), so each ends into
   the next and none plays twice running; sent back to hold from elsewhere - an offer
   not taken, the watcher - there is no count, and minutes waited choose it.
   Otherwise the busy line, `transfer_missed`, so an agent calls them back (first in
   the queue, `QUEUE.md`). **A list customer's hold over goes to Seri** when she can
   take it (F22, `CALL-LISTS.md`): her TwiML replaces the music, the call is marked
   hers (`seri_ready_at`) and is on hold no more - `onHoldSql` leaves it out, so the
   watcher never offers or rechecks it, and it holds the robot no more.
5. **The hold watcher** (`api/hold-watch.ts`, `checkHolds`), every 30 seconds in the
   api while automated calls are on: offers that never heard back ended, leads
   offered to whoever is free, then a lead nobody is coming for, or past the safety
   stop, sent back to `/auto/hold` at once through Twilio's API, cutting the music
   short (`recheckHold`, `via=watcher`). Who still waits is left alone. A call Twilio
   will not take is asked about: when Twilio's own record says it is over - the lead
   hung up as the api restarted, and its end report never reached us - it is ended
   here as that report would have (`closeFromTwilio`, `api/left-open.ts`: Twilio's
   `callEnd`, then `finishCall` and the call given its result; `auto_call.hold_closed`), so
   it never looks on hold for ever.
6. **Hanging up on hold** is `transfer_missed` at the call's end, never `hung_up` -
   they said yes and reached nobody.

**Whether a yes goes on hold at all** is `someoneOnOrJustOffCall` (`db/presence.ts`):
an active account with the switch on, and a call of theirs going - or one that ended
in the last two minutes while their browser has not said it is free since
(`JUST_OFF_A_CALL_SQL`): its note box is open. A lead's call that rang them and they
never answered is not one: otherwise someone away with the switch on would keep
every "yes" waiting on hold for two minutes. Two minutes, as a browser's word holds:
a note box left open longer, or a browser closed on it, stops counting by itself.
Someone free who did not take the ring does not count - they had their chance.
**Another of the robot's calls ringing its transfer counts too**
(`TRANSFER_RINGING_SQL`): with calls going at once, a second "yes" can come while the
first rings everyone free - their browsers say busy and no call is theirs yet, so
they are neither free nor on a call, and the second lead would hear the busy line
though someone will be free in seconds. The call asking leaves itself out. Such a
call is one whose part of Seri's ended with `transfer_to_agent`
(`calls.ai_ended_with`), or a list call whose key was 1 (`calls.key_pressed`, C13)
- the two kinds of "yes" there are (`TRANSFER_RINGING_SQL`).

**The music is Twilio's own classical hold music** - six tracks in a list in
`integrations/twilio.ts` (`HOLD_MUSIC`), more to be added there if wanted. Each runs 5
to 10 minutes, and Twilio asks `/auto/hold` again only when one ends: so the lead
hears their place when a track starts - every 5 to 10 minutes - and the watcher, not
the music, decides how soon they leave. Cutting a track to say the place again would
restart the same piece, so it is not done.

**Someone is on hold** is a call with `held_at`, no result yet, and not ended
(`ON_HOLD_SQL`) - while one is, the robot places no new calls (`AUTO-CALLS.md`,
"Traffic"). A list customer may wait on hold too (`CALL-LISTS.md`): **every held
lead comes before any list customer** - offered first (`waitingLeads`), and first
in the place in line said (`holdState`) - then the longest waiting, so a lead's
"yes" never waits behind a list's 1 (C13). A held list customer offered to the
person who came free rings them with the list's parameters (C14).

### The next person who comes free gets the waiting lead

- **When**: whenever someone's browser says it can take a call - at once when the
  note of their call is saved or skipped, and on each 30-second report
  (`POST /api/calls/ringable`) - or they switch "Taking calls" on (`api/calls.ts`,
  `offerHoldTo`). After the browser has its answer. The watcher also offers on every
  look, to anyone free: a browser whose word was missed, or someone who came free
  another way (their call ended with no note box - a call row the browser never saw).
- **Who**: the lead who has waited longest and is not ringing someone already rings
  the first free person who has never been offered that lead (`pickOffer`,
  `startOffer`), alone, for `auto_call_offer_ring_seconds` (20). One offer at a time
  per lead and per person.
- **How it rings**: an offer is a `call_offers` row (migration 020), written before
  Twilio is asked; then Twilio's API sends the call to `/auto/offer` (`sendToOffer`),
  cutting the music. That rings the one browser as a transfer - `ring=group`,
  `reason=transfer` - which the browser handles as any
  shared ring (`INCOMING-CALLS.md`, "A ring that goes to several people"). Nothing is
  said first: the music stops and it rings.
- **Taken**: as any transfer - `/auto/claim`, the lead and the call become theirs
  (`takeTransfer`, which also ends the offer `taken`), `transferred`.
- **Not taken**: `/auto/after` (its address names the `offer`) ends it - `declined`,
  `missed` when it rang out, or `failed` when the ring never completed (Twilio's
  `failed` or `canceled`) - and the lead goes back on hold, where `/auto/hold`
  decides again. Rang out: their switch is turned off, as for any transfer;
  declined: it stays on. Either way that person is never offered that lead again.
- **Ended once, never removed**: `taken`, `declined`, `missed`, `failed`, `hung_up`
  (the lead hung up while it rang), `expired` (open its longest ring and 30 seconds
  more - 90 seconds, `OFFER_STALE_SECONDS` - and never heard back: the watcher ends
  it), `unsent` (Twilio would not take the redirect, or the call was not ours to
  ring). The database holds one live offer per lead and per person, so two triggers
  at once - a browser saying it is free and the watcher's look - can never both ring
  (`call_offers_one_live_per_call`, `call_offers_one_live_per_agent`).

**Someone is still coming for a lead** (`someoneComing`, `db/hold-offers.ts`) while
anyone who takes transfers, and has never been offered this lead, is on a call, has
just finished one (the two minutes above), is free, or is ringing with another lead
now - or whoever another call's transfer is ringing. Nobody coming: the busy line at
the watcher's next look, rather than music for nobody. Someone who has had the lead
and not taken it is not coming for it, whatever they are doing.

**Twilio's two requests as the music is cut.** Twilio sends the music page's own
`<Redirect>` to `/auto/hold`, and the API redirect's address too, and follows the API
redirect; the music page's request comes first. So the offer row is written before
Twilio is asked, and `/auto/hold`, asked while an offer is live, answers with the
same ring and changes nothing.

### A lead calling back

The voicemail asks the lead to call back, and a lead the robot reached has no agent
of its own - nobody holds them, and the robot's call has nobody on it. So with
automated calls on, a call from a lead nobody holds or has called rings **everyone
free** together (`FREE_SQL`, at most ten). A lead with an agent of its own - who
holds them, or last called them (a robot call an agent took counts) - rings only that
agent, alone, and a ring they miss is a missed call, not passed on; nobody free, a
missed call. The first to accept takes the call and the lead (`/incoming/claim`,
`takeIncomingCall`, on `takeCallWithLead` like a transfer). How it is rung and ended
- `ringEveryoneTwiml`, the end taken from the whole ring - is in `INCOMING-CALLS.md`,
"Who rings".

The incoming-call card says why they are calling - "Calling back · automated call,
28m ago" when the robot is the only one who called them (`INCOMING-CALLS.md`, "On the
screen").

Someone we do not know rings the same way, made a lead as the call comes in - the card
"New caller" - and so does a call-list customer calling back, rung as theirs - "List ·
calling back" (`PAY-PER-CALL.md`, "Who is calling").

A call from the lead, answered or not, also stops the text questions: their next text
goes to a person (`STATE-MACHINE.md`, "2d").

## Rules

1. **The switch decides who is rung, not the role.** Off at every sign-in and
   sign-out.
2. **Free is one definition**, `FREE_SQL`: active, switch on, browser ringable, not on
   a call, not being rung from hold. Every ring and the robot's pace read it.
3. **A lead who said yes goes to whoever answers**, taken from anyone who held it;
   the lead's own agent, if free, rings alone first.
4. **Who let a ring run out is decided at the end of the whole ring**, never from one
   person's ring; only they are switched off, and only if still free.
5. **A "yes" waits on hold only while someone is coming for it** - never for nobody -
   and never past the safety stop, `auto_call_hold_max_minutes`.
6. **One offer at a time per lead and per person**, written before Twilio is asked;
   never the same lead twice to one person.
7. **Recorded from the moment a person answers**, the lead on channel 1.

## Data

| What | Where |
|---|---|
| The switch | `users.taking_calls`, `taking_calls_at`, `taking_calls_why` (migration 017) |
| The browser's word | `users.ringable_until` (migration 016) - not in the activity log |
| The transfer | `calls.agent_id` once taken, `script_result` `transferred` or `transfer_missed`; `leads.assigned_to` follows the call |
| The hold line | `calls.held_at` (migration 019); the hold, place-in-line and busy words and the voice on the call's bucket's row (`buckets`, migration 036, B53) - on the script's until then |
| Each ring from hold | `call_offers` (migration 020): the call, who was rung, when, and how it ended - written once, ended once, never removed |
| The settings | `auto_call_ring_seconds` 25, `auto_call_offer_ring_seconds` 20, `auto_call_hold_max_minutes` 10 |
| Every action | `calls.availability_changed`, `lead.picked_up`, `call.transferred`, `call.held`, `call.taken` (`AUDIT.md`) |

The columns are in `SCHEMA.md`.

## Code

| File | What it does |
|---|---|
| `backend/src/db/presence.ts` | `FREE_SQL`, `RINGABLE_SQL`, `ON_A_CALL_SQL`, `JUST_OFF_A_CALL_SQL`, `TRANSFER_RINGING_SQL`; `freePeople`, `setRingable`, `someoneOnOrJustOffCall`, `switchOffAfterMissedRing` |
| `backend/src/api/taking-calls.ts` | The switch: why it changed, and its activity row |
| `backend/src/api/calls.ts` | `POST /api/calls/ringable`, `POST /api/calls/taking-calls`, `GET /api/calls/config`; either saying someone is free offers them a lead on hold (`offerHoldTo`) |
| `backend/src/db/users.ts` | Where every session ends: the browser's word cleared; every write of the switch, with why |
| `backend/src/core/call-script.ts` | `planTransfer`, `planAfterHolder`, `rangOut`, `planNobodyTook`, `holdGoesOn`, `placeLine`, `pickOffer`, `MAX_RUNG_AT_ONCE` |
| `backend/src/db/auto-calls.ts` | `transferContext`, `takeTransfer`, `transferTakenBy`, `missTransfer`, `holdCall`, `holdState`, `ON_HOLD_SQL` |
| `backend/src/db/claims.ts` | `takeCallWithLead` - one person taking a call with a lead on it, the lead following the call |
| `backend/src/db/hold-offers.ts` | `startOffer`, `endOffer`, `someoneComing`, `OFFER_STALE_SECONDS` |
| `backend/src/db/calls.ts` | Who an incoming call rings; `takeIncomingCall` |
| `backend/src/api/hold-watch.ts` | The hold watcher, `checkHolds` and `offerWaiting` |
| `backend/src/api/left-open.ts` | `closeFromTwilio` - a call ended from Twilio's own record |
| `backend/src/integrations/twilio.ts` | `transferTwiml`, the hold page and `HOLD_MUSIC`, `holdTrackIndex`, `ringEveryoneTwiml` |
| `backend/src/integrations/twilio-calls.ts` | `transferRings`, `recheckHold`, `sendToOffer`, `callEnd` |
| `frontend/src/lib/presence.ts`, `frontend/src/lib/calling.ts` | What keeps this browser busy, and the 30-second report |
| `frontend/src/lib/taking-calls.ts`, `frontend/src/layout/TakingCalls.tsx` | The switch as the server holds it; the switch and its notice in the app bar |
| `frontend/src/lib/caller-context.ts` | "Calling back · automated call, 28m ago"; "Transfer · said yes" |

## Tests

| What | Where |
|---|---|
| The two minutes; busy, sign-out and deactivation clear it; the switch; who is free, on a call, just off one; the switch off after a ring let run out, in one statement | `scripts/presence-live-check.ts` |
| Who a lead on hold rings, one at a time, never twice to one person; expiry; who is still coming | `scripts/hold-offers-live-check.ts` |
| `takeTransfer`: taking over from the holder, the same request again, a second person refused, the browser's pick-up first, a deactivated account; `missTransfer` never overwriting; on hold the first time only, first in line, hanging up on hold | `scripts/auto-calls-live-check.ts` |
| A call back: holder, last caller, everyone free, nobody free; taken once | `scripts/calls-live-check.ts` |
| `planTransfer`, `planAfterHolder`, `rangOut`, `planNobodyTook`, `holdGoesOn`, `placeLine`, `pickOffer` | `src/core/call-script.test.ts` |
| The webhooks: the transfer, the claim, the ring's end in every way, the hold page, the offer | `src/api/__tests__/auto-call-webhooks.test.ts` |
| The watcher: who it sends back, offers first, one look at a time | `src/api/hold-watch.test.ts` |
| The switch's routes and records | `src/api/__tests__/taking-calls.test.ts` |
| What keeps the browser busy: several reasons at once, listeners told only of a change, `useBusyWhile` following its component | `frontend/src/lib/presence.test.ts` |
| Telling the server whether it can take a call: registered or not, busy at once, every 30 seconds, in order | `frontend/src/lib/calling.device.test.ts` |
| The switch: shown only with automated calls on, flips once saved, one save at a time, a failure leaves it as it was; the server's word taken from the report unless a switch here crossed it; "Missed a transfer" or "Missed a call" shown for those reasons only, gone once switched on | `frontend/src/layout/TakingCalls.test.tsx`, `frontend/src/lib/taking-calls.test.ts` |
| Seri's yes put through and taken | `npm run e2e` (`TESTING.md`) |

## Not done

- **A lead's own call back does not wait on the hold line** - only transfers wait.
- **Someone free who declined the group ring of a yes**, while someone else was on a
  call, is offered that lead once more, alone, from hold - group rings are not
  offers. Accepted: rare, and a second chance rather than a lost one.
- **Two tabs of one person**: a note box open in one while the other says
  "available" is not seen.

## Decisions

| Decision | By | Date |
|---|---|---|
| The "Taking calls" switch decides who is rung, not the role | Jeel | 2026-10-15 |
| Letting a transfer ring out turns the switch off | Jeel | 2026-10-15 |
| A lead who said yes goes to whoever answered, taken from anyone who held them | Jeel | 2026-10-15 |
| A "yes" nobody takes: the busy line, and the lead first in the agents' queue as "Wants a call" | Jeel | 2026-10-17 |
| The hold music is Twilio's own classical tracks | Jeel | 2026-10-21 |

## History

- 2026-12-28 · Her comeback after a transfer nobody took, whatever her bucket's Calls switch - the call already going · F47
- 2026-12-27 · Nobody took her yes: Seri comes back on her own call, once; nothing booked is still `transfer_missed` · F23
- 2026-12-27 · A list customer's hold over goes to Seri; a call she has is on hold no more · F22
- 2026-12-27 · From Seri on a call to us: rung through the claim, `/incoming/seri-back`, her comeback · F21
- 2026-12-27 · A ring to one agent handed to Seri lets them go - free again · F20
- 2026-12-26 · A call to us let ring out turns the switch off too, `missed_ring`; "Missed a call" in the app bar · F06
- 2026-12-22 · A new caller and a call-list customer calling back ring everyone free as a lead nobody owns does · docs audit, Phase 10
- 2026-12-17 · A list customer's 1 put through by `/auto/list-key` (`planListYes`), and counted as a "yes" ringing · audit
- 2026-12-15 · "The transfer" and "The hold line": the webhooks and the ring for a list customer - `reason=list`, their name and list · C14
- 2026-12-15 · "The transfer" and "The hold line": a list customer's transfer - its data, taken with no claim, its lines its list's bucket's, counted while it rings; held leads offered before list customers · C13
- 2026-12-15 · "Who is free": a rep on a list customer's call is not free · C05
- 2026-12-02 · Every "yes" is Seri's: put through by `/auto/ai-after`, not `/auto/gather`, which is gone; the ring and the end's address name no step, so the card reads "Transfer · said yes"; nothing said before the notice but her own line; `TRANSFER_RINGING_SQL` counts only her transfer. Untrue since: "a yes to a step whose choice ends in `transfer` (Q1)", the choice's reply before the ring and the hold line, a ring "shown as a yes to the script's first step", the e2e's Casey and Riley · Jeel: no bucket keeps a robot script · B54
- 2026-11-30 · The hold, place-in-line and busy lines and the voice are the call's bucket's (migration 036); a transfer from Seri in a bucket with no script rings as "said yes" with no step, and the ring after the lead's own agent no longer needs a step in its address · B53
- 2026-11-27 · Written from `AUTO-CALLS.md`'s "Who is free", "The transfer", "The
  hold line" and "A lead calling back", to the area template; the real-call notes to
  the tickets' *As built*; `takeCallWithLead` and `closeFromTwilio` named; the
  browser's parts ("In the browser", the switch in the app bar) moved in from
  `FRONTEND.md` · docs to the standard · D37, D26
- 2026-11-23 · A transfer and a call back that rang everyone free share one
  `takeCallWithLead` (`db/claims.ts`) · review Q4
- 2026-11-22 · Review fixes: nobody being rung from hold counts as free (H10); an
  accept that waited on the lock while the voicemail message took the call is
  refused (H8); `completed` taken only when the call is someone's (H9); a lead's
  missed call no longer keeps someone "just off a call" (M24); the hold music counted
  by tracks, not minutes - a first track ending between 6:00 and 6:59 began the list
  again (M21); an offer expires 90 seconds on, not a minute - an offer set to ring
  60 seconds expired as it rang (M22); a call whose end never came ended from
  Twilio's record 15 minutes on (`api/left-open.ts`) · review
- 2026-11-13 · A call Seri took counts as a transfer ringing once her part ended with
  `transfer_to_agent` - before, a "yes" during her transfer's ring heard the busy
  line, and she was told nobody was coming; found in the doc check after A20
- 2026-10-24 · A lead calling back whom nobody owns rings everyone free; taking it is
  its own webhook, `/incoming/claim`, and the whole ring's end decides (T19). Another
  robot call's transfer ringing counts as someone coming, and the hold watcher ends a
  held call Twilio says is over (T20 review)
- 2026-10-22 · The next person who comes free gets the waiting lead; someone writing
  the note of a call that just ended keeps a lead waiting, two minutes · T17
- 2026-10-21 · The hold line, the place in line counted from `held_at` in our
  database rather than a Twilio queue (`<Enqueue>`), the watcher's own 30-second
  checks · T16
- 2026-10-20 · The transfer: everyone free (T15a), the lead's own agent first
  (T15b), the switch off after a ring let run out (T15c). Built first with a report
  per person's ring (`/auto/rang`), which switched off a person whose ring a
  colleague's answer cut short; removed, and `/auto/after` decides from the whole
  ring
- 2026-10-18 · The browser says whether it can take a call (T9, migration 016); the
  "Taking calls" switch and `FREE_SQL` (T10, migration 017); a ring to several
  browsers (T11)
