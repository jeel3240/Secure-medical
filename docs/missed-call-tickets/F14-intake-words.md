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

**Depends on:** F12 · **Size:** M · **Status:** To do · **Deploy note:** the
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

- [ ] `ai/understand.test.ts`, `ai/speak.test.ts`, `ai/instructions.test.ts`: the
      intake's prompt and greeting; `sales` unchanged.
- [ ] `ai/knowledge.test.ts`: the pack loads with the new rule and version; every
      required id.
- [ ] `ai/safety.test.ts`: a read-back email and number pass.
- [ ] `npm run ai:eval:understand -- antibiotics` and `npm run ai:eval:speak --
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

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
