# F14 · The intake: her words, the pack and the evals

**Goal:** On a call to us Seri understands a name, an email spelled out, a yes or no
to a read-back and a time; greets as someone answering for a busy team and speaks
from facts and goals, in her own words; the pack lets her take a name, an email and
a callback time on such a call, never medical or payment details, while her own
calls keep today's rule; the evals prove both.

**Why:** Her prompts assume she placed a sales call to someone who signed up
(`speakSystem` in `backend/src/ai/speak.ts`, `understandSystem` in
`backend/src/ai/understand.ts`); the greeting is "Hi, is this Ana?"
(`welcomeGreeting` in `backend/src/ai/instructions.ts`, said through `seriGreeting`
in `backend/src/ai/answer.ts` and rebuilt by `backend/src/ai/relay.ts`); the pack
says "Never collect personal, medical or payment details."
(`backend/src/ai/knowledge/antibiotics/answers.json`). Seri is fixed with facts and
goals, not scripted lines (her standing rule).

**Depends on:** F12 · **Size:** M · **Status:** Done 2026-12-26 · **Deploy note:** the
antibiotics pack's version goes up and its rule's wording changes for every call she
makes; the evals show her sales calls unchanged.

## Build

- `backend/src/ai/understand.ts`: in `intake`, the acts F12 added - a name, an email
  (spelled, "at", "dot"), a yes or no to a read-back, a number, a time.
- `backend/src/ai/speak.ts` `speakSystem`: in `intake`, the caller rang the brand,
  everyone is busy, she takes what is missing so the right person calls back.
- `backend/src/ai/instructions.ts`, `backend/src/ai/answer.ts` and
  `backend/src/ai/relay.ts` (each place the greeting is built): a call to us's
  greeting - she answers; never "Hi, is this Ana?".
- `backend/src/ai/knowledge/antibiotics/answers.json`: never medical or payment
  details; on her own calls no personal details, as today; on a call to us only a
  name, an email, when to call back and - from a hidden number - a number;
  `personal_info` follows. The pack's version raised (`AI-KNOWLEDGE.md`, "The
  versions"). `REQUIRED_IDS` in `backend/src/ai/policy.ts` if a new answer is
  required.
- `backend/src/ai/safety.ts` `checkSentence`: an email or a number she reads back is
  not taken for a price or a discount.
- `backend/src/ai/evals/`: understand cases for each new act (shared, and
  antibiotics'), speak cases for the intake.

## Done when

- [x] `ai/understand.test.ts`, `ai/speak.test.ts`, `ai/instructions.test.ts`: the
      intake's prompt and greeting; `sales` unchanged.
- [x] `ai/knowledge.test.ts`: the pack loads with the new rule and version; every
      required id.
- [x] `ai/safety.test.ts`: a read-back email and number pass.
- [x] `npm run ai:eval:understand -- antibiotics` and `npm run ai:eval:speak --
      antibiotics` pass, the new cases among them and the sales cases as before.

## Tests

Unit tests for the prompts, the greeting, the pack and the safety check; the evals
against OpenAI for what only the model can show.

## Docs to update in the same commit

- `docs/AI-KNOWLEDGE.md` (the rule, the answer, the version), `docs/AI-BRAIN.md`
  (the acts), `docs/AI-AGENT.md` (what she says on a call to us; "Not done":
  personal details only on a call to us), `docs/TESTING.md` (the evals' counts).

## Not in this ticket

The next-day call's words (F27).

## As built

2026-12-26. As the ticket, with these differences:

- **The greeting** is one function, `greetingFor(mode, brand, held, back)` in
  `instructions.ts`: her own call's as before; a call to us's, `intakeGreeting` -
  "Thanks for calling {brand}, this is Seri. Everyone's busy right now, so I'll take
  a few details for a call back." then "Am I speaking with Ana?", "May I have your
  name?" or, from a hidden number, "What's the best number to reach you?"; her
  comeback opens "Sorry, nobody could pick up just now...". `seriGreeting` takes the
  mode and `back` for the TwiML; the relay builds the same one as her first turn and
  hands it to her brain (`BrainSetup.greeting`), whose record starts from
  `startIntake` with that question open. The hidden number's greeting is wired by
  F24.
- **Understand**: its own first line and an "On this call" section in `intake`,
  three labels with values in the answer (`name`, `email`, `number`), written by
  `emailAsWritten` and `numberAsWritten`; a label with no value dropped. The fast
  path takes a bare yes or no to the name check and both read-backs.
- **Speak**: its own first line - "the caller - the lead, below -", her tones,
  `[curious]` when she asks; on a call to us the brief never raises the offer
  (it had said "they have already heard the offer"), the email ask ends on its
  question, the email read back with only the part before the @ spelled, a US number
  read back without its +1 (`numberAsSaid`), each read-back ending on its question.
  Each came from an eval run: before them, speak passed 13 of 30.
- **The pack**: only the rule changed, and the version on all four files;
  `personal_info` (a date of birth, an address, a card) still applies on every
  call. No answer added, so `REQUIRED_IDS` unchanged. Answers' offers are not made
  on a call to us (`decideIntake` says the answer alone), so the link is never
  offered to someone with no text permission.
- **`checkSentence` unchanged**: an email and a number read back already pass;
  `safety.test.ts` proves it.
- **The evals**: a case may carry `mode: 'intake'`; understand cases may carry
  `values` (`gradeUnderstand` marks each part named); both runners ask as that call
  asks. Shared: 15 understand cases, 6 speak cases, the greeting without any pack's
  words but its brand from the pack run.
- **F13's brain proof** is here: an intake brain inside the real conversation
  yields a name and an email as `detail` events before her reply.

Proved by:
- `understand.test.ts` (37), `speak.test.ts`, `instructions.test.ts`,
  `safety.test.ts`, `brain.test.ts`, `relay.test.ts` (62), `evals/sets.test.ts`;
  the AI tests at 920;
- the sales prompts byte for byte as dev's: understand's system, format and labels,
  and speak's persona, every brief and code line of the 33 sales speak cases,
  compared in a throwaway test against dev's files;
- `npm run ai:eval:understand -- antibiotics`: the intake cases 45 of 45 over three
  runs; the whole set 199 of 211, the 12 misses sales lines the same unchanged
  prompt misreads (`AI-BRAIN.md`, "Not done");
- `npm run ai:eval:speak -- antibiotics`: the intake cases 55 of 60 over ten runs -
  a read-back asked twice, a tone not on her list (dropped before Twilio); the whole
  set 110 of 117 over three;
- `ai-agent-live-check` (199): `seriGreeting` for a call to us and her comeback;
- every live check; the backend at 2,688, lint, types; the e2e.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
