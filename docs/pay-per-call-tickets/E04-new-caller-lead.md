# E04 · A stranger on the number made a lead and rung

**Goal:** A caller we hold no lead for, on a pay-per-call number, is made a lead in
its bucket in one transaction and rings everyone free; missed, they hear the bucket's
line and get its text.

**Why:** The client asked, 2026-12-22, for pay-per-call callers to reach an agent;
Jeel decided the shape (`PAY-PER-CALL.md`, Decisions).

**Depends on:** E01, E02, E03 · **Size:** M · **Status:** Done 2026-12-22 - proved under
As built · **Deploy note:** none - no number is set until E07.

## Build

- `backend/src/db/calls.ts` `startIncomingCall`: no lead and `payPerCallBucketId` -
  in the same transaction: the lead saved by phone (the lock-or-save of
  `backend/src/db/take-in.ts`, shared, not copied, so a call and the poller taking
  the same phone wait for each other), a `called_in` conversation
  (`startConversation`), the arrival (`recordArrival`, `source = 'pay_per_call'`,
  `result = 'started'`, `moved_at` set), then on as for a lead nobody owns -
  everyone free (`ringFree`), or missed at once. `call.incoming` names the bucket and
  `newLead: true`.
- `backend/src/db/arrivals.ts` `recordArrival`: takes `movedAt`.
- `backend/src/api/twilio-webhooks.ts` `/incoming`: a missed new caller is texted
  (`sendMissedCallText`, first report only) and hears the bucket's line
  (`missedLine`) - both found through the new conversation.
- Twilio asking again: the second request finds the lead and the call, and keeps the
  first decision; no second lead, conversation or arrival.

## Done when

- [x] `backend/scripts/calls-live-check.ts`: a stranger on a pay-per-call number -
      lead, conversation, arrival and record in one transaction; everyone free in the
      TwiML; claimed by the first, refused for the second; missed - the bucket's line,
      one text, in the queue first; asked twice, one of each; a failure part-way
      leaves nothing; a blocked number rung, not texted.
- [x] Two calls from one new number at once: one lead (a live check with two
      clients).
- [x] `api/__tests__/calls.test.ts`: the missed new caller's TwiML has the bucket's
      line.
- [x] `npm run e2e`: a stranger dials the pay-per-call number, everyone free rings,
      one accepts and holds the lead; a second stranger nobody takes is texted and
      first in the queue.

## Tests

Live checks against a real Postgres - the transaction and the locks are the point;
the e2e because a call and a text change.

## Docs to update in the same commit

`docs/INCOMING-CALLS.md` ("Who rings": a stranger on a pay-per-call number; the
diagram), `docs/AUDIT.md` (`call.incoming`'s detail), `docs/POLLER.md` if the shared
lock-or-save moves, `docs/PAY-PER-CALL.md` (Status), this ticket and the tracker's
row.

## Not in this ticket

The card's words (E05); hold music and Seri (`PAY-PER-CALL.md`, "Not done").

## As built

2026-12-22. As the ticket, with these differences:

- **A caller who hides their number is not made a lead.** Twilio passes a stand-in
  in place of a hidden number: `+266696687` or `anonymous`. Only a US or Canadian
  number, E.164, is made a lead (`callerCanBeLead`, `backend/src/core/pay-per-call.ts`).
  Anyone else stays an unknown caller, recorded with the bucket: nobody could call
  them back or text them.
- **`lockOrSaveLead` is exported from `backend/src/db/take-in.ts`, not moved.** It
  takes the phone and the names, so a call and the poller share it.
- **`recordArrival` takes `moved`**, which writes `moved_at` as the arrival is
  written.
- **A bucket with no active flow fails the call whole.** `startConversation`
  throws, the transaction is taken back, and the caller hears the neutral line
  (`call.incoming_failed`), as for any database failure. Live-checked.
- **The e2e step is 29b**, after the two buckets' steps. Earlier, a missed caller
  first in the queue would have sat above step 27's call back.
- **The api container had stopped** before the e2e (SIGKILL). The cause, found
  after: the e2e runs beside the api in its container, and Docker had 1.9 GB of
  memory, so after an e2e run the api is killed. `TESTING.md`, "The end-to-end
  script", now says so. Nothing in this ticket touched the api's memory.

Proved by:
- `calls-live-check` at 190: made, rung, asked again, taken and refused; missed
  and first in the queue; two calls at once from one number; a blocked number; a
  failure part-way;
- the e2e at 261;
- the route and unit tests, and the rest of the gates, run before the merge.


Since E08 (2026-12-22): no pay-per-call number - anyone we do not know on our one number is made a lead, in the first bucket; the source is `called_in`, and `core/pay-per-call.ts` is `core/new-caller.ts`.

---

Design: `docs/PAY-PER-CALL.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
