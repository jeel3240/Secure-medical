# F46 · Only a whole email; a pause partway waited through

**Goal:** Seri keeps and reads back only a whole email - a name, an @, a domain. A
caller who pauses partway through giving one is let finish, and what they say on
both sides of the pause is read as one email.

**Why:** Found on F29's walk, step 11, 2026-12-28 (call 1764). The caller spelled the
part before the @, paused, and the end of their turn came at the pause; she read
"j e e l k a k a b i y a" back as their email. The rest, said over her read-back -
"one one at gmail dot com" - was joined to it by the model with two letters lost.
Their correction by parts put it right (F32), but a part of an email is no email,
as part of a number is no number (F39).

**Depends on:** F14, F32 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/core/lead-details.ts`: `emailShaped` - the shape every email in the
  app is checked against, exported.
- `backend/src/ai/policy.ts`: in `decideIntake`, an email that is not whole is never
  kept or read back. While they give one (`email: 'to_ask'`): no move - she says
  nothing, the state stays, and their next words come since her last reply with
  these, read as one turn (`readHistory`). As she reads one back: the whole asked for
  again (`ask_email`, `partial`), the one heard let go.
- `backend/src/ai/speak.ts`: the `ask_email` brief, `partial` - the whole email
  again, all of it, never one read back or guessed.

## Done when

- [x] `policy.test.ts`: part of an email while given - no move, the state as it was;
      the whole read back; part of one at a read-back - the whole asked, nothing kept.
- [x] `brain.test.ts`: on part of an email nothing is said; the rest, said next, is
      read back whole, and both parts reached understanding as one turn - shown
      failing with the rule off.
- [x] `speak.test.ts`: the `partial` brief.
- [x] `npm run ai:eval:understand -- antibiotics --case intake-email-two-parts --runs
      10`: 10/10.
- [x] `ai-agent-live-check` 207; `npm run e2e` 327.

## Tests

The unit tests, the understand eval, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this tracker.

## Not in this ticket

- A caller who stops after part of an email and says no more: after 6 seconds of
  silence she asks whether they are still there (`silenceMs`), and what they say next
  is read with the part.
- Part of a phone number while it is given still has the whole asked for (F39): the
  same wait may suit it, if the walk shows callers pausing there.

## As built

- As built above.
- Checks: backend 2844 tests, lint, both tsc; understand case 10/10; `ai-agent-live-check`
  207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
