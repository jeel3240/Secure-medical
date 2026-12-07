# B38 · Speak and understand read the pack

**Goal:** Seri's speak and understand steps take the brand, the offer and the
products from the call's pack - and no campaign words are left in their code.

**Why:** `BUCKETS.md`, "Seri with several buckets": one Seri, handed the lead's
bucket's pack; a lead never hears another bucket's offer.

**Depends on:** B37 · **Size:** M · **Status:** Done 2026-12-01 - the brand, offer and
products from the call's pack; every prompt the same, byte for byte · **Deploy note:**
none.

## Build

- `backend/src/ai/speak.ts`: the persona, the offer line, the products line, the
  opening brief and the opening line built from `pack.campaign`; the functions take
  the pack (the brain already holds the knowledge per call - `ai/brain.ts`).
- `backend/src/ai/understand.ts`: the prompt's brand and the product reason from the
  pack.
- **Proved unchanged:** before the change, a test captures the speak and understand
  prompts built today for a set of moves; after it, the same prompts built from the
  antibiotics pack are byte for byte the same.
- `grep -i "edrugstore\|25%\|antibiotic"` in `backend/src/ai/*.ts` (not tests, evals or
  pack files) finds nothing.

## Done when

- [x] The before-and-after prompt test passes - 2,709 prompts, byte for byte.
- [x] `src/ai/speak.test.ts`, `understand.test.ts`, `brain.test.ts` pass, using the
      antibiotics pack.
- [x] The `grep` above is empty for speak and understand - built differently, below.
- [x] `npm run ai:eval:speak` and `npm run ai:eval:understand` run once by hand on the
      antibiotics pack - the scores in *As built*, no worse than the last run.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` (the speak and understand steps), `docs/BUCKETS.md`.

## Not in this ticket

Safety and policy (B39).

## As built

- **Speak** (`ai/speak.ts`): the persona's brand and offer line from
  `knowledge.campaign`; `moveBrief`, `replyBrief` and `codeLines` take the call's
  `Campaign` first - the opening's brief ("Seri from" the brand, `offer_brief`), the
  virtual-assistant brief, the other-products offer (`products_line`), "They have
  already heard the offer" (`offer_brief`), and the introduction said by code
  (`opening_line`). `OPENING_LINE` is gone. The brain hands them its call's pack's
  campaign (`brain.ts`), as does the speak test set (`evals/speak-run.ts`).
- **Understand** (`ai/understand.ts`): the prompt's brand, and the product reason -
  "not `product` in particular", its example the first of the product objection's
  `lead_says`, already in the pack (`productNo`).
- **Proved unchanged:** before the change, a script built every prompt the two steps
  make - speak's persona, a brief for every move and every variant of it, for each of
  who is there, with and without a name, at three records, ten replies of several
  moves, the code lines, the understand prompt, its messages, format and labels: 2,709
  in all - 2,247 of them holding the offer, 273 the brand, 78 the products. After it, the same
  2,709 from the antibiotics pack: the same, byte for byte. Run once, by hand - the
  script is not kept, as the signatures it calls changed; `campaign.test.ts` keeps
  antibiotics' prompts to the words, in full sentences.
- **Another pack** (`campaign.test.ts`): with a made-up campaign, no brief for any move
  holds antibiotics' brand, offer or products, nor what the code writes of the
  persona and the understand prompt - what is left is the pack's own files (a rule,
  the products). And `brain.test.ts`: a call handed another pack says its
  introduction, and tells speak and understand its brand and products.
- **Built differently - the grep:** for `speak.ts` and `understand.ts` it is empty. Over
  all of `backend/src/ai/*.ts` it still finds the registry in `knowledge.ts` (it names
  its packs' folders, and its comments give antibiotics' values as examples),
  `policy.ts` and `safety.ts` (B39), and a comment in `relay.ts` on the pack every
  call uses until B40.
- **The test sets** (OpenAI, by hand, 2026-12-01): speak 163 of 165 over five runs
  (98.8%; A34's last, 149 of 150, 99.3%) - the two misses one run in five each,
  `ask_time_closed_day` (a person offered with nobody free) and `which_next_after_two`
  (two questions); understand 368 of 392 over two runs (93.9%; A34's, 92.3% and
  91.8%), every stop, wrong person and wanting a person read right. The requests are
  the ones before, byte for byte, so what moves is the model's own.
- **`npm run e2e`:** 143 checks, every one passed - her calls through the real relay
  and brain.
- **Counts:** jest 2085 to 2089 (`campaign.test.ts` 14 to 15, `brain.test.ts` 31 to 34).
- **Seen failing first:** sixteen breaks, each failing a test - the brand written back
  into the persona, its partner sites, the opening's brief, the virtual-assistant
  brief or the understand prompt; the offer written back into the persona or "already
  heard"; the offer line in place of the brief's, in the persona or the opening's
  brief; the products line written back; antibiotics' introduction said by code; the
  product, or its example, written back into the understand prompt; another
  objection's words as the example; and the brain handing speak antibiotics' brand or
  introduction whatever its call's pack. Two were first caught by the compiler only,
  and rewritten so a test had to catch them.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
