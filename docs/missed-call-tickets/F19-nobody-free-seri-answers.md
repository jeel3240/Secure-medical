# F19 · Nobody free: Seri answers a call to us

**Goal:** A call to us - a lead's, a new caller's, a list customer calling back -
with nobody to ring goes straight to Seri in `intake` mode when she can take it; when
she cannot, the caller gets today's line.

**Why:** The client's request, decided with Jeel on 2026-12-26 (`MISSED-CALLS.md`,
"When Seri answers"). Today `startIncomingCall` (`backend/src/db/calls.ts`) saves
such a call `missed` at once and `/incoming` plays `missedCallTwiml`.

**Depends on:** F02, F05, F14, F16, F17, F18 · **Size:** M · **Status:** Done 2026-12-27 ·
**Deploy note:** from this deploy Seri answers calls to us when nobody is free -
watch the first ones on the timeline.

## Build

- `backend/src/db/calls.ts` `startIncomingCall`: with nobody to ring, asks
  `seriCanTake` (F11) for the call's bucket inside its transaction; yes - the call
  left open, `seri_ready_at` set, a new kind (`seri`); no - `missed` at once, as
  today. Every ring also gets `seri_ready_at` when Seri could take it, for F20.
- `backend/src/api/twilio-webhooks.ts` `/incoming`: the `seri` kind -
  `seriTwiml` in `intake` with the action `/incoming/seri-after` (F18); `missed` and
  `list_missed` as today.
- `backend/scripts/end-to-end.ts`: the steps that expect the line on a missed call
  with antibiotics' calls on (steps 26 and 29b) now expect Seri - the relay stood
  in - and a step where she books a time and the lead is on the queue with it.

## Done when

- [x] `api/__tests__/calls.test.ts`: nobody free - Seri's TwiML for a lead, a new
      caller and a list customer; Seri unable for each reason - the line.
- [x] `backend/scripts/calls-live-check.ts`: the call left open with
      `seri_ready_at`; Seri unable - `missed` at once, the SMS lead texted, the new
      caller not.
- [x] `npm run e2e`.

## Tests

Route tests for each caller and each reason she cannot; the live check for what is
written; the e2e for the whole call.

## Docs to update in the same commit

- `docs/INCOMING-CALLS.md` ("A missed call": Seri first), `docs/PAY-PER-CALL.md`
  ("Someone we do not know"), `docs/CALL-LISTS.md` ("A customer calling us back"),
  `docs/AI-AGENT.md` (calls to us), `docs/AI-RELAY.md`, `docs/AUDIT.md`,
  `docs/TESTING.md`, `docs/MISSED-CALLS.md` Status.

## Not in this ticket

A call rung with nobody picking up (F20). A hidden number (F24).

## As built

- **`startIncomingCall`** takes `seriCanTake` and asks it only with nobody to ring,
  for the call's bucket - the lead's newest conversation's (`leadBucketIdSql`; a new
  caller's the first bucket's, made just before), a list customer's their list's
  (`listCustomerCalling` now returns it). Yes: the row written open with
  `seri_ready_at`, `call.incoming` with `to: 'seri'`, and the new kind
  `{ kind: 'seri', callId, leadId, listCustomerId }`. No, or no bucket: missed at
  once, as before. Twilio asking again: hers again while nobody is free; someone
  free by then is rung.
- **"Every ring also gets `seri_ready_at`" moved to F20.** Marked here, a ring that
  ran out would play today's line with no text and no missed-call callback (F18's
  rule for a call she could take) until F20 hands it to her. F20, which builds the
  ring running out to her, marks the ring in the same change.
- **`/incoming`**: the `seri` kind gets `seriTwiml` in `intake`, its action
  `INCOMING_SERI_AFTER_PATH` (new constant, `integrations/twilio.ts`), greeted by
  `seriGreeting` with `mode: 'intake'`. Her greeting not to be had - the bucket
  switched off between the transaction and the TwiML - or anything throwing, is her
  failing: `seriFailedTwiml`, shared with `/incoming/seri-after` - a callback due
  now, the call ended missed, the goodbye. Log events `call.seri_unavailable`,
  `call.seri_answer_failed`.
- **The end-to-end script**: step 29b's second stranger now talks to Seri through
  the real relay and brain - his name, his email read back, a time said back and
  booked - and is checked saved missed with her result, his time booked, his fields
  filled, her part on his timeline, never texted, and on the queue as Wants a call;
  step 29d's list customer reaches her and hangs up (`hung_up`, still on the
  Missed calls card). Step 26 is a ring - F20's. The script's app is given
  `seriCanTake`; its OpenAI stand-in returns the intake's values; its relay stand-in
  hands over every `<Parameter>` (the mode with the call); the relay and the
  stand-in close before step 30, not after step 28.
- Checks: `calls-live-check` 299; `calls.test.ts` 104; e2e 282.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
