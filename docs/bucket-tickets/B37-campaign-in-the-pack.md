# B37 · The campaign in the pack

**Goal:** everything that makes Seri antibiotics' - the brand, how she introduces
herself, the offer and its percentage, the products line, the product objection - is
data in the pack, with antibiotics' values exactly as they are in the code today.

**Why:** the brand and offer are hard-coded in Seri's code, not only in the knowledge
files (survey, 2026-11-27): `ai/speak.ts` (the persona, "up to 25% off your first
order", the products line, the opening brief, `OPENING_LINE`), `ai/understand.ts` (the
prompt's brand, the "not antibiotics" reason), `ai/safety.ts` (only 25 allowed),
`ai/policy.ts` (objection and topic ids), `ai/knowledge.ts` (the product types).

**Depends on:** B36 · **Size:** S · **Status:** Done 2026-12-01 - `campaign.json`,
antibiotics' words copied exactly and held to the code by a test · **Deploy note:**
none - data, no reader yet.

## Build

- `backend/src/ai/knowledge/antibiotics/campaign.json`: `brand`, `assistant`, the
  intro and opening lines, `offer_line`, `offer_percentage`, `products_line`,
  `product_objection` (the id now hard-coded as `dont_need_antibiotics`),
  `product_types` - each value **copied exactly** from the code it will replace, with
  where it came from listed in this ticket's PR.
- `ai/knowledge.ts`: the campaign checked with the pack - every field present;
  `offer_percentage` a whole number from 1 to 100; `offer_line` contains it; the
  objection id exists in the pack's playbook; the product types match the products.
- A test that pins it: antibiotics' campaign values equal today's constants -
  written **before** B38 and B39 remove those constants, so the move is proved
  word for word.

## Done when

- [x] `src/ai/knowledge.test.ts`: the campaign checks, each refusal.
- [x] The pinning test passes (`src/ai/campaign.test.ts`).
- [ ] Jeel has read the campaign file - it changes no words. Shown to Jeel with the
      ticket's report, 2026-12-01; that it changes no words is the pinning test's.

## Tests

The unit tests.

## Docs to update in the same commit

`docs/AI-AGENT.md` (what she knows: the campaign), `docs/BUCKETS.md`.

## Not in this ticket

Reading it (B38, B39).

## As built

- **The file**, `knowledge/antibiotics/campaign.json`, at the pack's version,
  `approved-2026-11-23` - nothing she is given changed, so no new one: `brand`,
  `product`, `offer_line`, `offer_brief`, `offer_percentage`, `opening_line`,
  `products_line`, `product_objection`, `product_types`, and a `note` for people.
  Where each came from - the list this ticket asked for in its PR; the branch merges
  into `dev`, so it is in the doc instead: `AI-KNOWLEDGE.md`, "The campaign".
- **Built differently: no `assistant`.** There is one Seri (`BUCKETS.md`, "Seri with
  several buckets"): her name stays in the persona and the understand step. How she
  introduces herself is the pack's `opening_line`, which must say "Seri from" its
  brand - the words speak's opening brief gives her - so the line said by code and
  the one speak words agree.
- **Built beyond the ticket:** `product` ("antibiotics", the understand step's "not
  antibiotics in particular") and `offer_brief` ("up to 25% off **their** first
  order": speak's briefs speak of the lead, where she says "your"). Without them B38
  could not build those prompts word for word from the pack. The understand step's
  example of that no is the product objection's `lead_says`, already in the pack.
- **The checks** (`checkCampaign`, `campaignFits`, `ai/knowledge.ts`): every field
  there and not empty; the percentage a whole number from 1 to 100, and both offer
  lines saying "up to" it - the safety check's rule; the opening line her tones only
  (`strayBrackets`, `tone.ts`), saying "Seri from" the brand and the offer as
  `offer_line` has it; no placeholder anywhere in the campaign; the product types
  ids, each once, each product's type one of them and each some product's; the
  product objection an id in the playbook; the four files one version. A blank field
  is named once, not again by the checks that compare it with another. The list of
  types in code (`PRODUCT_TYPES`, `ProductType`) is gone: a product's type is a
  string, checked against its pack's.
- **The pinning test** (`campaign.test.ts`): each value, put back in its sentence,
  equals what the code builds today - speak's persona (its first line, "say ...
  exactly so"), `OPENING_LINE` and `codeLines`, the opening, virtual-assistant and
  products briefs, "They have already heard the offer"; the understand prompt's first
  line and its product reason; safety allowing the percentage and no other from 1 to
  100, and both offer lines; the policy answering the product objection, and no other
  objection, with the products offer; the types the list in `knowledge.ts` held. B38
  and B39 keep it, handing the code the pack, as their proof of no change.
- **Safety:** the campaign's opening line joins "every line in the knowledge files
  passes unchanged" (`safety.test.ts`).
- **Counts:** jest 2055 to 2085 (`knowledge.test.ts` 25 to 40, `campaign.test.ts` 14,
  new, `safety.test.ts` 210 to 211).
- **Seen failing first:** eighteen breaks, each failing a test - any percentage let
  through; an offer line without "up to"; a tone not hers; an opening not saying "Seri
  from" the brand, or without the offer line; a placeholder in a campaign line; a
  product type not listed, a type no product has, a type listed twice; a product
  objection not in the playbook; the campaign's version not compared; the campaign
  handed out wrong; the registry without the campaign; and in the file, the brief's
  offer, the products line, the opening line and the product each changed by a word,
  and the percentage. Two were first caught by the compiler only, and rewritten so a
  test had to catch them.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
