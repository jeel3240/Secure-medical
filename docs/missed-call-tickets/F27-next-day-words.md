# F27 · What Seri says on it

**Goal:** On the next-day call Seri's first line is said word for word, made by the
code - "Hi Ana, this is Seri from eDrugstore. We see you called us yesterday. Can I
connect you to an agent?" - the day, never the time; a yes is transferred, nobody
taking it brings her back for a time; a no gets a time offered, or a goodbye.

**Why:** Jeel, 2026-12-26: "do not speak exact time ... just friday is enough"; yes -
transfer. A line that must be exact is said by the code, as her opening line is
today: the greeting by Twilio (`welcomeGreeting`, `backend/src/ai/instructions.ts`,
through `seriGreeting` in `backend/src/ai/answer.ts`, rebuilt in
`backend/src/ai/relay.ts`) and code lines by `codeLines` (`backend/src/ai/speak.ts`).
Everything after, in her own words.

**Depends on:** F14, F23, F26 · **Size:** M · **Status:** To do · **Deploy note:**
none.

## Build

- `backend/src/ai/instructions.ts`, `backend/src/ai/answer.ts` and
  `backend/src/ai/relay.ts`: in `call_back`, the greeting from `dayWords` (F25), the
  name we hold and the brand from the pack's campaign - "Hi, this is Seri from
  eDrugstore." with no name; never a time.
- `backend/src/ai/policy.ts` `decide` in `call_back`: yes - `transfer_to_agent`;
  nobody takes it - the comeback in `intake` (F23's path); no - a time offered
  (`book_callback`) or the end; a question answered from the pack; a stop as today.
- `backend/src/ai/speak.ts` and `backend/src/ai/understand.ts`: `call_back` mode -
  the person rang us before and nobody took it.
- `backend/src/ai/evals/`: understand and speak cases for the call.

## Done when

- [ ] `ai/instructions.test.ts`: the greeting with a name, without, "yesterday", "on
      Friday"; never a time in it.
- [ ] `ai/policy.test.ts`: yes - transfer; no - a time offered; a stop.
- [ ] `npm run ai:eval:understand -- antibiotics` and `npm run ai:eval:speak --
      antibiotics` pass, the new cases among them.

## Tests

The greeting's and the policy's unit tests; the evals.

## Docs to update in the same commit

- `docs/AI-AGENT.md` (the next-day call), `docs/AI-BRAIN.md` (`call_back` mode),
  `docs/AI-RELAY.md` (the greeting), `docs/TESTING.md`.

## Not in this ticket

The voicemail (F28).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
