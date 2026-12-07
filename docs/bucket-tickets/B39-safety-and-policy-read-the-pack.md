# B39 · Safety and policy read the pack

**Goal:** the safety check allows the pack's own offer percentage, and the policy's
ids come from the pack, with the ids every pack must have checked at start-up.

**Why:** `backend/src/ai/safety.ts` (`wrongPercentage`) blocks any percentage but 25;
`backend/src/ai/policy.ts` names objection and topic ids in code
(`OBJECTION_ANSWERS`, `WORDED_OBJECTIONS`, `OPENING_TOPICS`, `HEALTH_ANSWERS`, the
products offer, `dont_need_antibiotics`).

**Depends on:** B37 · **Size:** S · **Status:** Done 2026-12-01 - the pack's percentage
and product objection; the ids the code names in every pack · **Deploy note:** none.

## Build

- `safety.ts`: `wrongPercentage` allows the pack's `offer_percentage`. The specialist
  lines and the medical-word list stay shared - they name no brand.
- `policy.ts`: the product objection from `pack.campaign.product_objection`; a
  `REQUIRED_IDS` list in code - the answer, objection and topic ids the policy relies
  on - and `ai/knowledge.ts` refuses a pack missing any of them.
- Proved unchanged for antibiotics, as in B38: today's decisions on the existing
  policy tests are the same with the pack.

## Done when

- [x] `src/ai/safety.test.ts`: a pack at 30% allows 30 and blocks 25; antibiotics
      unchanged.
- [x] `src/ai/policy.test.ts`: every existing case passes with the pack; the product
      objection from the pack.
- [x] `src/ai/knowledge.test.ts`: a pack missing a required id refused, naming it.

## Tests

The unit tests.

## Docs to update in the same commit

`docs/AI-AGENT.md` (safety, the decide step), `docs/BUCKETS.md`.

## Not in this ticket

Choosing the pack per call (B40).

## As built

- **Safety** (`ai/safety.ts`): `checkSentence(sentence, offerPercentage)` - the one
  percentage she may say is the call's pack's, still only with "up to" before it.
  The conversation is handed it (`ConversationSetup.offerPercentage`), by the relay
  from its pack - antibiotics' for every call until B40; the speak test set grades
  with it (`gradeSpeak`), and `ai:replay` passes it. The other rules and the
  specialist lines are unchanged, the same for every bucket.
- **Built beyond the ticket - a percentage in words, to a hundred:** "eleven" to
  "nineteen" were not numbers to it (only "fifteen" was), "one hundred" read as 101,
  and in "up to thirty percent" it read "to thirty" as the amount - no number, so
  refused. Antibiotics never met it: its 25 in words is "twenty-five", read whole. Now
  a word read before a number word is not part of it, and "up to" is looked for
  before the number. Every percentage from 1 to 100, in figures and in words, is
  allowed to the pack whose offer it is and to no other (`safety.test.ts`).
- **The policy** (`ai/policy.ts`): a no to the product itself is the objection the
  pack's campaign names. The ids it names are constants (`EMERGENCY_ANSWER`,
  `HEALTH_ANSWERS`, `BUSY`, `THINK_ABOUT_IT`, with `OBJECTION_ANSWERS` and
  `WORDED_OBJECTIONS`), gathered in **`REQUIRED_IDS`** - ten answers and six
  objections. Built beyond the ticket: it holds the ids the understand step's label
  definitions name as well (`offer`, `upset`, `personal_info`, `customer_service`,
  the health answers, `think_about_it`) - a pack without one would leave a label
  defined that the pack does not offer; `understand.test.ts` keeps the prompt and the
  list in step. The opening's topics are not required: a pack without one only loses
  a label.
- **The loader** (`requiredIds`, `knowledge.ts`): `answers.json: no answer
  "emergency" - named in code, so every pack needs it (REQUIRED_IDS, policy.ts)`, the
  same for an objection; every required id tried, one at a time. Two older tests now
  name a required id they renamed as well.
- **Proved unchanged for antibiotics:** before the change, a script took safety's
  verdict on 2,177 sentences - every quoted string in the safety, speak and
  conversation tests and the speak test set, every line in the pack, and every
  percentage from 0 to 100 in figures and words, with and without "up to" - and the
  policy's decision on every label the understand step can write, from seven points
  in a call, for each of who is there: 1,428. After it, the 3,591 the two runs share
  are the same, byte for byte (the rest are code the script read from the test files
  as it changed).
- **Another pack:** a call whose pack is at 30% says "up to 30%" and has "up to 25%"
  replaced, through the real relay (`relay.test.ts`); a pack's own product objection
  gets the other products, and antibiotics' means nothing to it (`policy.test.ts`,
  `campaign.test.ts`); every pack compiled in passes safety with its own percentage.
- **The grep:** `safety.ts` and `policy.ts` hold no campaign's words now; what is left
  in `backend/src/ai/*.ts` is the registry in `knowledge.ts` and a comment in
  `relay.ts` on the pack every call uses until B40.
- **`npm run e2e`:** 143 checks, every one passed.
- **Counts:** jest 2089 to 2120 (`knowledge.test.ts` 40 to 59, `safety.test.ts` 211
  to 216, `policy.test.ts` +3, `campaign.test.ts` 15 to 17, `relay.test.ts` 51 to 52,
  `understand.test.ts` +1).
- **Seen failing first:** twelve breaks, each failing a test - safety allowing 25
  whatever the pack; "to thirty" read as no number; "up to" looked for before the
  first word; "one hundred" as 101; "twelve" not a number; the conversation or the
  relay passing 25 whatever the call; the policy taking antibiotics' product objection
  whatever the pack; an understand-named id, or a routed objection, left out of
  `REQUIRED_IDS`; a missing answer, or objection, let through by the loader. One was
  first caught by the compiler only, and rewritten so a test had to catch it.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
