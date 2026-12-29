# What Seri knows

Everything Seri may say about eDrugstore is in four JSON files in `backend/src/ai/knowledge/antibiotics/` - the antibiotics bucket's pack (below, "Packs") - written from the client's emails and a crawl of edrugstore.com and approved by Jeel. `backend/src/ai/knowledge.ts` imports them - so the build carries them into `dist/` - checks them once when the api starts, and hands them out typed. Listed here: what each file holds, which parts a call reads, the rules the files keep, each version, and where the words came from. How a call uses them - the approved answers said by code, the facts each reply's brief carries - is [AI-BRAIN.md](AI-BRAIN.md).

## Packs

What she knows is a **pack** per bucket (B36): a folder of the four files,
`backend/src/ai/knowledge/<key>/`, named by its key - antibiotics' is `antibiotics`,
the only one so far.

- **Compiled in, by a registry.** `PACKS` (`knowledge.ts`) imports each pack's files,
  so the build carries them into `dist/`; the production image holds only what is
  imported there, so a pack is in `PACKS` or it does not exist. A pack is added -
  its folder, and its line in `PACKS` - with its bucket's Seri (B49), and with its own
  test cases (`evals/<key>/`, B42): a pack compiled in without them fails the tests
  (`evals/sets.test.ts`).
- **Named by its bucket.** `buckets.knowledge_key` (`SCHEMA.md`); empty, the bucket
  has no pack, and none of its leads is called (`AUTO-CALLS.md`, "When a lead is
  called") - a call answered there all the same gets a goodbye and a call back due
  now, its calls switched on or not (`seriGreeting`, B40, B54). Its calls cannot be
  switched on without one (`callsRefusal`, B58).
- **Checked at start-up, every one** (`loadPacks`): the first broken pack stops the
  api, named with its every problem (`BUCKETS.md`, Decisions: a broken knowledge pack stops the API, 2026-11-27); a key not written as
  one, or in the registry twice, stops it too. Then every bucket's key must be a pack
  in the registry, or the api refuses to start naming the bucket and the pack
  (`ai_pack_unknown`, `api/index.ts`); the database not answering then is no reason to
  refuse - it starts, and says so (`api.packs_unchecked`).
- **Each call its bucket's** (B40). The relay is handed every pack (`loadPacks()`,
  `api/index.ts`) and takes the one the call's bucket names - its conversation's
  bucket (`callPackKeySql`, `db/buckets.ts`); picked back up after the line drops,
  the one it started with (`AI-AGENT.md`, "When the line drops").
- **Recorded on each call.** A call she takes saves the pack's key with its version
  (`calls.ai_knowledge_key`, `ai_knowledge_version`), and `ai_agent.started` both.
- **A test pack, never registered** (`pack-fixtures.ts`, B40): antibiotics' files with
  a campaign of its own - Acme Health, up to 30% off the first month - its brand and
  offer wherever antibiotics' answers say theirs, its own product objection and its
  own version. Checked by the loader like any pack; the tests use it to prove a
  call, a brief or a check takes its own pack's words. Not in `PACKS`, so no bucket
  can name it.

## The files

| File | Holds |
|---|---|
| `answers.json` | 10 rules, and 37 spoken answers - 36 approved, 1 open (`medical_web`) - each with the questions it answers, its words, who approved it and when (`source`), and the offers it leads to |
| `products.json` | The 30 products she may name - 7 antibiotics, 4 STI antivirals, the Emergency Medical Kit and 18 test kits - each with a line to say about it; `site_price_usd` for reference only |
| `sales-playbook.json` | How she talks (`style`), the 9 objections, the closing questions, what she never does (`never`), and how a change is tested (`learning`) |
| `campaign.json` | What makes her the bucket's (B37): the brand, what the offer is for, the offer - as she says it and as her briefs speak of it - and its percentage, her introduction, the other products, the objection that is a no to the product itself, and the types a product may be (below, "The campaign") |
| `data/edrugstore-site/` | The crawl the files were written from - reference only, **never read by the app** (below) |

The four files share one version, saved on every call she takes with the pack's key (`calls.ai_knowledge_version`, `ai_knowledge_key`), so what she knew on any call can be traced.

## What a call reads

Not all of a file reaches a call. The rest is kept for people - the record of what the client approved. The loader checks it too - all but each answer's `note`, each product's `site_price_usd` and the `note` atop `products.json` and `campaign.json`, which it never reads - so a broken file stops the api either way.

| File | Read by a call | Kept for people |
|---|---|---|
| `answers.json` | `rules` (speak's persona); each answer's `id` and first three `questions` (the understand step), its words - `answer`, or `fallback_answer` while its `status` is `needs_confirmation` (said by code) - and its `offers` (the policy) | each answer's `topic`, `source` and `note` |
| `products.json` | each product's `name` and `spoken_line` (speak's persona) | `slug`, `type`, `rx_required`, `url`, `site_price_usd` |
| `sales-playbook.json` | `style` and `never` (speak's persona); each objection's `id` and `lead_says` (the understand step); the `approach` of `have_doctor`, the one objection she words herself (the policy carries it on its move) | the other objections' `approach`, every objection's `example`, `closing`, `learning` |
| `campaign.json` | `brand`, `offer_line`, `offer_brief`, `opening_line` and `products_line` (speak); `brand`, `product`, and the first of the `product_objection`'s `lead_says` in the playbook (the understand step) - since B38; `offer_percentage` (the safety check) and `product_objection` (the policy) - since B39 | `note`; `product_types`, which the loader checks each product's `type` against |

The other objections never reach her as an approach: three are an approved answer, said word for word (`scam` as `scam`, `too_expensive` as `cheaper_pharmacy`, `never_signed_up` as `how_got_number` - `OBJECTION_ANSWERS`, `policy.ts`), and the rest are a route in code - a no, busy, the link, the other products, the wrong person. Their `approach` says so, for a person reading the file.

## The campaign

What made her antibiotics' was written into her code, not the files: the brand, the
offer, her introduction. B37 copied each value into `campaign.json`, word for word,
and B38 had speak and understand read them from the call's pack - every prompt the
two build, 2,709 across every move, kind of reply and call, the same byte for byte
before and after - and B39 safety and the policy, their verdicts and decisions for
antibiotics the same, 3,591 compared. A new bucket's pack says its own: a lead hears
only their bucket's brand, offer and percentage.

| Field | Antibiotics' | Read by |
|---|---|---|
| `brand` | eDrugstore | Speak's persona, twice ("You are Seri, eDrugstore's virtual assistant ... one of eDrugstore's partner sites"), the opening's brief ("Seri from eDrugstore") and the virtual-assistant brief; the understand step's first line |
| `product` | antibiotics | The understand step's no to the product itself: "not antibiotics in particular" |
| `offer_line` | up to 25% off your first order | Speak's persona: "say ... exactly so"; and inside `opening_line` |
| `offer_brief` | up to 25% off their first order | Speak's briefs - the opening, and "They have already heard the offer": they speak of the lead, so a second form of the same offer |
| `offer_percentage` | 25 | The safety check: the only percentage it lets her say on the pack's calls, in figures or words, with "up to" before it (`checkSentence`, `safety.ts`; the relay hands the conversation the pack's) |
| `opening_line` | [friendly, upbeat] This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. [curious] Would you like to hear more about it? | Said by code once the greeting is answered (`codeLines`, `speak.ts`) - `OPENING_LINE` until B38 |
| `products_line` | at-home STI test kits and other treatments | Speak's brief for the other-products offer |
| `product_objection` | `dont_need_antibiotics` | The understand step: the first of its `lead_says`, "I don't need antibiotics right now", is its example of a no to the product. The policy: the objection that is a no to the product, not the offer, answered with the other products |
| `product_types` | `antibiotic`, `antiviral`, `kit`, `test_kit` | The loader's own list (`knowledge.ts`) - read from here since B37 |

Her name is not a field: there is one Seri (`BUCKETS.md`, "Seri with several
buckets"), and her persona and the understand step name her. How she introduces
herself is the pack's - its `opening_line` - and it must say "Seri from" the brand,
the words speak is told to use when it words her introduction itself.

## The rules the files keep

| Rule | How it is kept |
|---|---|
| **No prices, ever** | `site_price_usd` is stored for reference; the typed product (`KnowledgeProduct`) has no field for it, so it never reaches a call. Every sentence is checked for a price before it is said as well (`AI-AGENT.md`, section 6) |
| **An answer not yet confirmed is said only as its fallback** | `status` is `approved` (by the client or Jeel) or `needs_confirmation`; one that needs confirmation carries a `fallback_answer`, and that is all a call gets of it (`spoken`). Only `medical_web` is open: she says "We're calling on behalf of eDrugstore." |
| **An answer's words are facts, its offers beside them** | What an answer leads to - `connect` (a person), `callback`, `link` - is its `offers` list, never in its words: said word for word, an answer's own "I can connect you now" was said with nobody free, and offered again what the lead had turned down. Which offer is made, and in what words, is the policy's, by who can take the call and what was already offered ([AI-BRAIN.md](AI-BRAIN.md), "Rules"). Five answers carry offers - `price` (connect, link); `which_medication`, `medical_question` and `upset` (connect, callback); `personal_info` (link) - and the ending each once had is kept in its `note`. `products_overview`, `talk_to_doctor` and `customer_service` only mention a representative, and have none |
| **Objections are named by id** | `not_interested`, `too_expensive`, `scam`, `busy`, `think_about_it`, `have_doctor`, `dont_need_antibiotics`, `never_signed_up`, `wrong_person` - how the understand step labels them (`objection:<id>`). `not_interested` and `wrong_person` are written as the plain acts instead, so each has one label. `dont_need_antibiotics` is the campaign's `product_objection` |
| **The ids the code names are in every pack** | `REQUIRED_IDS` (`policy.ts`, B39): the answers `emergency`, `medical_question`, `which_medication`, `scam`, `cheaper_pharmacy`, `how_got_number`, `offer`, `upset`, `personal_info`, `customer_service`, and the objections `scam`, `too_expensive`, `never_signed_up`, `have_doctor`, `busy`, `think_about_it` - the ones the policy says, answers with, words or routes, and the labels the understand step's prompt defines. Any other answer or objection a pack may have or leave out |
| **One placeholder** | `{callback_number}` in an answer is the number the call came from (`TWILIO_PHONE_NUMBER`), read out digit by digit as the voicemail message reads it (`spokenNumber`): (480) 470-8259 on production, the dev number (480) 530-8582 on a laptop |
| **One line is code's** | That she is the brand's virtual assistant when asked if she is a person (approved by Jeel): the brief is in `speak.ts`, the brand the campaign's. Her saved introduction is the campaign's `opening_line` since B38 - `OPENING_LINE` in `speak.ts` before |

**The loader's checks** (`checkKnowledge`, for each pack by `loadPacks`, `knowledge.ts`), every problem in every file listed by file and field - `answers.json: answers[id=price].answer is missing`:

- every field it reads present and not empty; one version shared by the four files;
- answer ids, objection ids and product slugs each used once; an objection id in small letters, digits and underscores, as the understand step writes it;
- `status` and `rx_required` from their lists, a product's `type` from the campaign's `product_types` - and each of those some product's; an offer known, and not listed twice;
- product URLs `https://`;
- an open answer has its `fallback_answer`;
- no placeholder but `{callback_number}` in anything she says, and none at all in the campaign - the opening is said as written, the rest go into her briefs;
- every id the code names (`REQUIRED_IDS`, B39) - `answers.json: no answer "emergency" - named in code, so every pack needs it`;
- the campaign (B37): `offer_percentage` a whole number from 1 to 100, and both offer lines saying "up to" it, as the safety check lets her say an offer; the opening line her tones only (`TONES`, `tone.ts`), saying "Seri from" the brand and the offer as `offer_line` has it; `product_objection` an objection in the playbook.

Any problem and the api does not start: `api.refused_start` with `reason: ai_knowledge_invalid` and the `pack`, one line per problem, then it exits - whether or not Seri is switched on, since a broken file is a bug in the repo. `api.started` names each pack and its version - `antibiotics approved-2026-12-26`. The tests load the real files (`knowledge.test.ts`), so a broken one fails before a deploy; `campaign.test.ts` holds antibiotics' campaign to the words that were in the code (above, "The campaign"), and the test pack to its own.

## The versions

| Version | What changed | Why |
|---|---|---|
| `approved-2026-12-26` | The rule "Never collect personal, medical or payment details." became "Never ask for medical or payment details. On your own calls take no personal details at all; on a call to us that nobody could take, take only a name, an email and when to call back - and, from a hidden number, a number to call back on." `personal_info` (a date of birth, an address, a card) unchanged | Seri answers calls nobody took (Phase 11, F14). Her own calls measured unchanged: their prompts are the same byte for byte |
| `approved-2026-11-23` | The `have_doctor` objection's wording moved from code into its `approach`, word for word, and `learning` brought up to date. Nothing she is given changed | Editing the file had changed nothing (review Q1) |
| `approved-2026-11-17` | Five answers' offers moved out of their words into `offers`; an `id` on each objection | The policy and the understand step (A26) |
| `approved-2026-11-16b` | The `wrong_person` objection: "Only when they say it plainly: apologize and end." (was "Apologize and end.") | A21's call 109 |
| `approved-2026-11-16` | After a no, the why asked alone, and another no ends the call; one question in a reply, never two | A21's call 99 |
| `approved-2026-11-13` | Businesslike words - never "no worries", "when you're ready", "take your time" or "I'm here for you", nor the lead's name in a line of sympathy; "Who is this?" (`why_calling`) without the partner sites | A21's calls 89 and 90 |
| `approved-2026-11-12` | Four lines of speaking style: contractions; varied words, never two replies starting the same way; now and then a small first word ("So", "Oh", "Actually"), never "um" or "uh"; matching the moment | The first test calls (A02) |
| `approved-2026-11-11` | The first | A03 |

## Where it came from

The client's emails of 2026-11-05 (the goal, the rules, delivery, what not to do) and 2026-11-09 (the call's questions, objections, products and the offer); edrugstore.com, crawled 2026-11-09 (its FAQ, policies and product pages); Jeel's legal, safety and privacy wording, and his approvals, 2026-11-09 and 2026-11-11. Each answer names its source.

**The crawl**, `data/edrugstore-site/`, is the material the files were written from. The app never reads it.

| File | What |
|---|---|
| `site-products.json`, `site-products.csv` | All 186 products on the site: name, category, price, an Rx flag (a first guess), description, URL |
| `pages-index.json` | All 576 crawled pages, tagged product, category, info, doctor profile or home |
| `raw/edrugstore-site-crawl.json` | The full crawl, 13 MB. Git-ignored: regenerate it rather than commit it |

Crawled through a browser from the site's sitemap, blog posts left out. Two pages failed: `/bundles/` and one doctor profile.

## How to add an entry

1. Edit the file, in its pack's folder - an answer, a product, an objection, a line of style - with its `source` for an answer. Never edit it on the server.
2. Bump `version` in the pack's four files to `approved-YYYY-MM-DD`.
3. Run the loader's tests (`npm test`), the pack's understand and speak test sets (`npm run ai:eval:understand -- <pack>`, `npm run ai:eval:speak -- <pack>`, B42) and the real calls replayed (`npm run ai:replay`) - [AI-BRAIN.md](AI-BRAIN.md), "Tests". A new answer id or objection id is a new label the understand step can write.
4. A row in "The versions" above, and a PR into `dev`.

## History

- 2026-12-26 · `approved-2026-12-26`: on a call to us nobody could take she takes a name, an email, when to call back and from a hidden number a number - nothing else, and nothing personal on her own calls · F14
- 2026-12-17 · The broken-pack decision named, not numbered · audit
- 2026-12-02 · A bucket with no pack is not called at all - it said a call the script places there goes to the script; the robot's script is removed · Jeel: no bucket keeps a robot script · B54
- 2026-12-01 · Each pack has its own test cases beside the shared ones, run by naming it (`npm run ai:eval:speak -- <pack>`); a pack compiled in without them fails the tests · B42
- 2026-12-01 · Each call gets its bucket's pack; `loadKnowledge()` - antibiotics' for every call - gone, the tests and evals naming it (`pack('antibiotics')`), and `checkKnowledge` given the key every time; a test pack, never registered (`pack-fixtures.ts`); `api.started` names each pack and its version · B40
- 2026-12-01 · Safety and the policy read the campaign: `offer_percentage` the one percentage she may say on the pack's calls, `product_objection` the no to the product; every pack must have the ids the code names (`REQUIRED_IDS`), or the api refuses to start · B39
- 2026-12-01 · Speak and understand read the campaign from the call's pack - its brand, offer lines, introduction, other products, product and the product objection's first `lead_says`; every prompt the same byte for byte; safety's percentage and the policy's objection still in code until B39 · B38
- 2026-12-01 · The campaign: a fourth file, `campaign.json` - antibiotics' brand, product, offer in its two forms and percentage, introduction, other products, product objection and product types, each copied word for word from the code and held to it by `campaign.test.ts`; checked with the pack; a product's type checked against the pack's own types, no longer a list in code. Read by no call until B38 and B39; the version unchanged, as nothing she is given changed · B37
- 2026-11-30 · Packs: the three files moved, unchanged, to `knowledge/antibiotics/`; a registry, `PACKS`, every pack checked at start-up and named when broken; each bucket names its pack (`buckets.knowledge_key`) and the api refuses to start on one not compiled in; each call records the pack's key (migration 037) · B36
- 2026-11-27 · Written from `AI-AGENT.md` section 5; the counts checked against the files (10 rules, 37 answers, 30 products, 9 objections); "all of it goes into her instructions, about 3,500 words" dropped as the removed brain's · D41
- 2026-11-23 · `approved-2026-11-23`; what a call reads, and what is kept only for people, written down - since the new brain not all of the files reached OpenAI, as the doc had said · review Q1
- 2026-11-19 · The whole files stopped going to OpenAI on every call: her instructions built from them (`buildInstructions`, about 3,500 words, 3,300 when first built, sent with a cache key and read from OpenAI's cache 87-95% of the time) went with the one-request brain, and the answer test set and the instructions' snapshot test with them · the new brain reads only what each step needs · `AI-BRAIN.md`, History
- 2026-11-17 · Offers out of the answers' words, ids on the objections; the cases those answers touch, three runs each, 44 of 45 · A26
- 2026-11-16 · `approved-2026-11-16` and `-16b` · A21's calls 99 and 109
- 2026-11-13 · `approved-2026-11-13` · A21's calls 89 and 90
- 2026-11-12 · `approved-2026-11-12`, four style lines; the answer test set, old and new side by side, 198 and 199 of 201 · A02's calls
- 2026-11-11 · The three files, and the loader that stops the api on a broken one · files, not database tables: nobody edits answers from a screen, and every change goes through a PR either way · A03
