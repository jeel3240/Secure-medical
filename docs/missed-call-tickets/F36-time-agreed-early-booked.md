# F36 · A time agreed before the last details is booked

**Goal:** A caller who names their time before Seri has all their details - "call
me tomorrow at 12" while she still needs a name and an email - has that time booked
once the details are taken.

**Why:** Found on F29's walk, 2026-12-28 (call 1752). The caller named "tomorrow at
12 PM"; she said it back and they agreed; the number, the name and the email
followed, and the policy booked the time agreed (`timeAgreed`). The call's own check
refused it: a call back is booked only for a time named in her reply the lead has
just answered (`toHandoff`'s `before`, A21 call 92) - here the email's read-back. "Not
booked: they have not agreed this time with you." Nothing was booked; she had already
said goodbye. Calls where the time came last were booked, which is why the walk's
earlier steps passed.

**Depends on:** F12 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/callback-time.ts`: `namesClock` - whether words name a time of day
  at all, as `saysClock` reads one: digits or words, the minutes, AM or PM, "noon".
- `backend/src/ai/conversation.ts`: `saidBackReply` - the newest of her replies the
  lead has answered that named a time of day, else the one they just answered; the
  check (`toHandoff`'s `before`) reads it.
- `backend/src/ai/actions.ts`: `ActionContext.before` says so.

## Done when

- [x] `callback-time.test.ts`: `namesClock` - "12 PM", "3:30 p.m.", "twelve PM",
      "three thirty PM", "ten oh five AM", "noon"; an email or a number read back, a
      question with no time, "24 hour" are not.
- [x] `conversation.test.ts`: a time said back and agreed, then an email read back -
      the yes books it; a later time she named is the one checked - a booking for the
      earlier one is refused. The first fails on the old check.
- [x] `npm run e2e` 29k: Kim names her time first, Seri says it back, takes her name
      and email - read back - and the yes to the email books the time, with no refusal
      on the call's record.

## Tests

The unit tests and the end-to-end script.

## Docs to update in the same commit

`docs/AI-AGENT.md` (the guard, the call back's time), `docs/MISSED-CALLS.md`,
`docs/TESTING.md`, this tracker.

## Not in this ticket

- What the reply after a refused action says - F37.
- What she says when she books it - F38.
- Whether they agreed stays the brain's (`timeAgreed`); the check asks only that she
  said that time to them and they answered, as before.

## As built

- As built above. An email with "1 a m" in it read back would name a time: the newest
  reply with a time would be the read-back, the booking refused, and she says the
  time back again (F37).
- Checks: backend 2812 tests, lint, both tsc; e2e 324.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
