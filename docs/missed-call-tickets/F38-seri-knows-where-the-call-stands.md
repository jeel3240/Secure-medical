# F38 · Seri knows where the call stands

**Goal:** On a call to us, every reply Seri words is told the call's goal and where
it stands - each thing the team needs, taken or still open, and the time in words -
and her goodbye after a booking is told the day and time booked. Facts, not lines:
she words her reply herself.

**Why:** Found on F29's walk, 2026-12-28 (call 1752). Her brief said what to do in this
reply, never where the call stood. Asked only to offer a person while a hidden
caller's number was still being read back, she said "Thanks for confirming the number
ending in seven two" - nothing was confirmed. Booking a time agreed many replies
earlier, she was told only "say the call back is booked for the time they agreed", and
said "We'll have someone call you back today" for tomorrow at 12. Jeel, 2026-12-28: no
hard-coded lines - give her clear context of the call's goal and what she needs to do.

**Depends on:** F14 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/speak.ts`: `whereItStands` - on a call to us: the goal (the team
  calls them back at a time they agree; take down only what is still needed), their
  number when one is needed, their name, their email - each given, read back and not
  yet said to be right, confirmed or held - and the call back, in words: agreed, said
  back and not agreed, a day with no hour, or none; never to be read out, nothing said
  to be confirmed, taken down or booked unless it is. `replyBrief` holds it after the
  steps. `BriefClock` - now and the lead's zone - for the times; a booking's last line
  names the time booked (`endLine`).
- `backend/src/ai/brain.ts`: the brief given the clock.
- `backend/src/ai/evals/speak-run.ts`: the brief given the case's clock.
- `backend/src/ai/evals/shared/speak-cases.ts`: `intake_book_after_details`,
  `intake_offer_number_unconfirmed`.

## Done when

- [x] `speak.test.ts`: `whereItStands` - each status; nothing off a call to us; the
      brief holds it after the steps; a booking's goodbye told "tomorrow at 12 PM your
      time", not "the time they agreed".
- [x] `npm run ai:eval:speak -- antibiotics`: the two new cases - "tomorrow" and "12",
      never "today"; the offer without "confirming" - and every case, 82/82 over two
      runs.
- [x] `npm run e2e` 29k: her goodbye's brief names the time booked and that it is
      agreed; 29j: Rex's email "nothing more needed"; 325 checks.

## Tests

The unit tests, the speak evals and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

- Her own calls and the next-day call: no details to take (`intake` absent), so
  nothing to stand; their goodbye after a booking is told the time all the same.
- The number she read back being the wrong one - F39.

## As built

- First held before the steps: the offer case said "Thanks for confirming" once in
  three. After the steps, and "they have not yet said it is right" in place of "not
  confirmed yet": the call-to-us cases 24/24 over four runs.
- Two e2e checks that took any "email" in the brief for an email question now look
  for the question itself.
- Checks: backend 2822 tests, lint, both tsc; speak evals 82/82; `ai-agent-live-check`
  207; e2e 325.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
