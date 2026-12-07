# B42 · The evals per pack

**Goal:** the understand and speak test sets belong to a pack, so a new bucket's Seri
is measured on its own cases before her switch goes on.

**Why:** `backend/src/ai/evals/` (`speak-cases.ts`, `understand-cases.json`) pins
antibiotics' brand and answers. A new pack needs its own cases (`BUCKETS.md`: copy,
edit, **test**, then switch on).

**Depends on:** B37 · **Size:** S · **Status:** Done 2026-12-01 - a pack's own cases and
the shared ones, run by naming the pack · **Deploy note:** none - tools run by hand.

## Build

- The cases move under `backend/src/ai/evals/antibiotics/`, unchanged.
- `npm run ai:eval:speak -- <pack>` and `npm run ai:eval:understand -- <pack>`: run a
  pack's cases with that pack; a pack with no cases is refused, naming what is missing.
- The cases that test shared behaviour (a stop, talking over, silence) stay shared and
  run with every pack.

## Done when

- [x] Both runners, run by hand on antibiotics: the same results as before the move -
      in *As built*.
- [x] A unit test for the runner's arguments and the refusal.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` (the test sets), `docs/BUCKETS.md`.

## Not in this ticket

A second pack's cases (B49).

## As built

- **Where the cases are** (`backend/src/ai/evals/`): antibiotics' own in
  `antibiotics/` - `speak-cases.ts`, 19 cases, and `understand-cases.json`, 167 - and
  the ones every pack runs in `shared/` - `speak-cases.ts`, 14, and
  `understand-cases.json`, 29. Each case moved unchanged. The case's shape and the
  greeting stay in `speak-cases.ts`; `understand-grade.ts` reads a file of cases
  (`toUnderstandCases`) instead of the one file.
- **Which are shared:** a case that names nothing of antibiotics - not its brand,
  offer, percentage, product or other products, a product's name, or a sentence of
  any of its answers - and, for understand, gives no label but one every pack has
  (an id in `REQUIRED_IDS`, or the code's own topics, `uncovered` and
  `real_person`), and, for speak, no answer, objection or products move. Found by a
  script, then held to it by a test with antibiotics' pack and the test pack. On the
  understand side: a stop, the wrong person, checking the line, a voicemail, a
  call-back time, the opening's replies; on the speak side: a person or a call back
  offered, the team busy, a specialist's question, asking why, a time said back, a
  closed day, asking again, the virtual assistant, and her last lines. Two speak cases
  that looked shared - `still_here` and `anything_else` - carry antibiotics' answers
  in the turns before them, and five understand cases carry an answer's sentence:
  they stay antibiotics'.
- **The shared speak cases open with the running pack's introduction** (`opened`):
  the turns before them begin with the pack's opening line, her tones taken out -
  for antibiotics the same words they were written with.
- **`evals/sets.ts`:** `OWN_CASES`, each pack's own by key; `speakSet` and
  `understandSet` - a pack's run, the shared cases then its own, with the pack;
  `takePack` - the run's one word that is neither a flag nor a flag's value.
  Refused, said plainly and exiting 2 before any OpenAI key is needed: no pack named
  (`name the pack: npm run ai:eval:speak -- <pack> [flags]; the packs with speak
  cases: antibiotics`), two named, a pack not compiled in, and a pack with no cases of
  its own - naming the file to write and `OWN_CASES`. A pack's own are required: the
  shared ones alone measure nothing of its answers.
- **Built beyond the ticket:** every pack compiled in must have cases of both kinds,
  or the tests fail - so a new pack cannot reach the registry without them (B49).
  `understand.test.ts` holds every pack's labelled set, its own and the shared, to
  the labels OpenAI can write with that pack.
- **The same results as before the move:** before it, a script built every prompt
  both runners send for antibiotics - 33 speak cases, 196 understand cases and the
  answer format, 230 in all - and after it, from the new sets; the 230 are the same
  byte for byte, the cases with them. Then both run by hand against OpenAI, at the
  last recorded counts: speak 161 of 165 (97.6%; recorded 163 of 165), each miss a
  single run of five; understand 366 of 392 (93.4%; recorded 368 of 392), stop,
  the wrong person and wanting a person right every time read. With the prompts the
  same, the two cases either way are OpenAI's run to run.
- **Tests:** `evals/sets.test.ts`, 16 - the arguments, each refusal, antibiotics' set
  as it was, every case as its file has it, the shared cases holding nothing of any
  pack and only labels every pack has, run with the test pack its introduction and
  none of antibiotics', a pack's own naming only its ids. jest 2128 to 2144.
- **Seen failing first:** ten breaks, each failing a test - a flag's value taken as
  the pack; two packs, the first taken; an empty list of cases accepted; a pack not
  compiled in run with antibiotics'; the shared speak cases, or understand cases,
  left out; the shared speak cases with antibiotics' introduction whatever the pack;
  a pack with an empty list counted as having cases; her introduction with its
  tones; what a case allows dropped on reading. Three were first caught by the
  compiler only, and one by no test - rewritten, and a test added, so a test had to
  catch each.
- **Left as it is:** `npm run ai:replay` is antibiotics' still - every call it replays
  was; and the playbook's `learning` note names the commands without a pack - a
  pack's files change with their version, and nothing she is told changed.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
