# F42 · One question at a time, and the name taken named

**Goal:** On a call to us, Seri asks one question at a time - the time said back is all
she asks, so a caller's yes or no answers it - and she knows whom she is speaking
with, so a word misheard later is never taken for a new name.

**Why:** Found on F29's walk, step 9 redone, 2026-12-28 (call 1754). The caller gave
"tomorrow, ten AM"; she said it back and added "Do you have any other questions for
me before I pass along your details?" - one reply, two questions, though her brief
said "Nothing after it". The caller's "No" answered the second; the policy took it as
the time refused and asked for a time again ("I already told you"). Then "ten",
misheard as "Payne", was read as nothing - rightly - but her next reply called the
caller "Payne": her brief said only "Their name: taken", and the caller had said they
were Jeel. Jeel: fix with context - the goal of the call and where it stands - never
scripted lines (F38's rule).

**Depends on:** F38 · **Size:** S · **Status:** Done 2026-12-28 · **Deploy note:**
none.

## Build

- `backend/src/ai/speak.ts`: `throughQuestion` - a piece of her streamed words up to
  and with her first question; `hasWords` - a piece holds words, not only spaces, a
  closing quote or a tone. `whereItStands` - the name taken named, "Ben - taken,
  nothing more needed". The confirm-time step says why it is the only question.
- `backend/src/ai/brain.ts`: a reply that is not an ending is said up to and with
  her first question, nothing after it - as an ending's questions are never said
  (call 95). Words cut are noted, `ai_brain.after_question`.
- `backend/src/ai/policy.ts`: a first name given on the call is held (`heldName`),
  as a name we hold and checked is.

## Done when

- [x] `brain.test.ts`: the words after her question never said or kept; cut inside a
      piece too; `ai_brain.after_question` only when words were cut.
- [x] `speak.test.ts`: `throughQuestion`, `hasWords`; the name taken named, or
      "taken" when none is held.
- [x] `policy.test.ts`: a given first name held.
- [x] The speak set: `intake_confirm_time_alone` - the walk's turns; 18/20 before,
      40/40 after - and `intake_misheard_not_a_name` - "Payne" said 6/20 before, 0/30
      after. The full set 86/86 over two runs.
- [x] `ai-agent-live-check`, `npm run e2e`.

## Tests

The unit tests, the speak eval, the live check and the end-to-end script.

## Docs to update in the same commit

`docs/AI-BRAIN.md`, `docs/MISSED-CALLS.md`, `docs/LOGGING.md`, `docs/TESTING.md`,
this tracker.

## Not in this ticket

- **Her own voice heard as the caller** (call 1753, the walk's first try): her
  greeting stopped at "Thanks for calling eDrugstore", "Thanks for calling." came back
  as the caller's words, and she answered it; the caller had said nothing. The caller
  was on speaker (Jeel, 2026-12-28): her voice from the phone's speaker reached its
  microphone, and Twilio's speech detection (`interruptible: 'speech'`, low
  sensitivity) stopped her before our code heard anything. Not seen on any call on a
  handset. A guard in our code - words that are only hers taken as her own voice -
  would also drop a caller saying her words back ("tomorrow at 10 AM"), so none is
  built; it came back on five more calls on speaker, and Twilio's own filter, by the
  voice's word timings, is on since F45.
- A "no" to a time said back still asks for a time afresh, as F12 wrote it; with one
  question, it answers the time.
- Tones she makes up ("[courious]") are dropped before the voice (`withTone`), never
  heard; the speak grader counts them, the model's own noise.

## As built

- As built above.
- Checks: backend 2839 tests, lint, both tsc; speak set 86/86; `ai-agent-live-check`
  207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
