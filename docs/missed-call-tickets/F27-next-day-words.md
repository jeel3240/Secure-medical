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

**Depends on:** F14, F23, F26 · **Size:** M · **Status:** Done 2026-12-27 · **Deploy note:**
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

- [x] `ai/instructions.test.ts`: the greeting with a name, without, "yesterday", "on
      Friday"; never a time in it.
- [x] `ai/policy.test.ts`: yes - transfer; no - a time offered; a stop.
- [x] `npm run ai:eval:understand -- antibiotics` and `npm run ai:eval:speak --
      antibiotics` pass, the new cases among them.

## Tests

The greeting's and the policy's unit tests; the evals.

## Docs to update in the same commit

- `docs/AI-AGENT.md` (the next-day call), `docs/AI-BRAIN.md` (`call_back` mode),
  `docs/AI-RELAY.md` (the greeting), `docs/TESTING.md`.

## Not in this ticket

The voicemail (F28).

## As built

- **The greeting**: `callBackGreeting` (`instructions.ts`), through `greetingFor`
  with the day (`calledDay`); `seriGreeting` reads the call it returns
  (`call_back_of`) and the person's phone for `dayWords` in their zone
  (`leadTimeZone`); the relay builds the same from `AiCall.calledAt` (`PARTY_SQL`,
  `resumeAiCall` too). With no day - never on a next-day call - her own call's.
- **The policy**: `startCallBack` - `call_back`, past the opening, `identity`,
  `interest: 'yes'`, a person offered, `offer_connect` open - and her own call's
  `decide` from there; only the booking's reason is its own ("Called us; we called
  back - wants a call back."). No separate rule path was needed: her own call's
  already transfers on a yes, offers a time on a no, answers, stops.
- **Nobody takes the transfer**: F23's comeback, now for a list customer's next-day
  call too (`seriComesBack` takes an automated call with `call_back_of`).
- **Speak and understand**: their first line in `call_back`; speak is told not to
  raise the offer unless asked.
- **The evals**: four understand cases and two speak cases (`mode: 'call_back'`,
  `callBackOpened`); the speak runner opens such a case with her greeting. Full
  sets: understand 201 of 215 (the four failures are older cases), speak 118 of
  123. **The call-back offer asked two questions** in 2 of 3 runs - `OFFERS.callback`
  now says one question, the time only after a yes, on every call; then every case
  with that offer passed 5 of 5.
- `ai-agent-live-check`: her greeting from a real next-day call; the end-to-end
  script's 29f checks her first line.
- Checks: Seri's tests 938, `ai-agent-live-check` 202, e2e 297.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
