# B13 · Migration: remove what moved

**Goal:** the columns whose facts now live in `bucket_arrivals` or `buckets` - or that
were never used - are removed, so each fact is stored once.

**Why:** Jeel, 2026-11-27: the database stays clean, each fact in one place, copied
then removed (`BUCKETS.md`, "The database").

**Depends on:** B11, B12, B14, B15, B23, B33, B35, B36, B50, B53 · **Size:** S · **Status:** Done 2026-12-12, on production the same day · **Deploy
note:** **a later deploy than B11, B14, B15 and B23** - production must already run code
that no longer reads or writes these columns before they go, and that writes each robot
call's conversation before its bridge goes. There is no rollback after this one.

## Build

A migration (the next free number) that drops `leads.source`, `leads.group_id`,
`leads.group_name`, `leads.ezt_added_at`, `leads.previous_lead_id`,
`flows.ezt_group` and the index `idx_leads_received` (013).

**First it fills in a missing arrival** for each lead with a conversation and none,
by 028's rule (its first conversation, its bucket, `COALESCE(ezt_added_at,
created_at)`, `source` and `ezt_added_at` from the lead): the leads the old poller
took in between 028's `migrate` and `up`. Found by B09: without it their source and
createdAt would go with the columns.

**It stops, naming what it found, unless:**

- every lead with a conversation has an arrival, and its first arrival's
  `ezt_added_at` and `source` equal the lead's columns (nothing differs that would
  be lost);
- `previous_lead_id` is NULL on every row;
- at most one distinct `group_name` is in `leads`, and if B21 has set the antibiotics
  bucket's group, it is that one - otherwise group data would be lost;
- `flows.ezt_group` is NULL on every row.

**And the bridge B15 left** (030): the trigger `calls_conversation_bridge` and its
function, which give a robot call the old code writes without a conversation its
lead's newest. Production then runs code that always names one; after this, a call
with none is refused (`calls_automated_has_conversation`). It stops unless every
automated call has its conversation.

**And the settings row B33 left** (033): `settings.message_missed_call`, kept for the
old code while 033 deployed; nothing reads it since. It stops unless the row still
equals antibiotics' `buckets.missed_call_text` - a difference is words that would be
lost.

**And the settings row B35 left** (039): `settings.ai_agent`, Seri's one switch,
kept for the old code while 039 deployed; nothing reads it since. Deleted with no
check against antibiotics' `buckets.ai_agent_on`: the new code switches the
bucket's and never this row, so the two may rightly differ, and nothing is lost -
039 copied it, and every switch since is an `ai_agent.switched` row.

**And the script's copy of the call lines B50 and B53 left** (035, 036):
`call_scripts.opt_out_words`, `opt_out_body`, `voicemail_body`, `link_text`, `voice`,
`hold_body`, `hold_next_body`, `hold_place_body` and `busy_body`, kept for the old code
while they deployed; nothing reads them since. It stops unless each active script's nine still
equal its bucket's - a difference is words that would be lost. A seeded script
(`scripts/seed.ts`, `seedBucket`) stops writing them.

**And the knowledge key B36 left optional** (037): a call Seri took while 037
deployed - by the code before it - has a version and no key. They are given
`antibiotics`, the one pack that code knew, and then a call she took must have its
key: `CHECK ((ai_started_at IS NULL) = (ai_knowledge_key IS NULL))`, beside
`calls_ai_started_with_version`.

Any code still writing them goes in this ticket: `grep` for each column in `src` and
`scripts` must find nothing but migrations. Among them, found by B11: the checks that
set `ezt_added_at` to show it is no longer read - queue, Admin > Leads, the lead card,
Overview and `received-live-check` - lose those lines.

## Done when

- [x] `scripts/remove-moved-upgrade-check.ts` (B03): from the previous migration with
      matching data, the columns are gone and nothing else changed; a lead with a
      conversation and no arrival gets one by 028's rule; with one lead whose
      `source` differs from its arrival, the migration stops; the same for a non-NULL
      `previous_lead_id`, two group names, and a set `flows.ezt_group`.
- [x] `grep` for every dropped column in `backend/src` and `backend/scripts` finds only
      migrations.
- [x] The same check: `message_missed_call` deleted when it equals antibiotics' text;
      the migration stops when it differs (B33). `ai_agent` deleted whatever it says
      (B35).
- [x] `scripts/live-checks.sh`, `npm run e2e`, `npm run speed` pass.

## Tests

The upgrade check and the full suite.

## Docs to update in the same commit

`docs/SCHEMA.md` (the `leads` and `flows` rows; the index), `docs/WORKFLOW.md` ("Where the files stand": the
deploy-after rule), `docs/EZTEXTING-API.md` (the field mapping), `docs/RUNNING.md` (its
sample query reads `source` and `ezt_added_at`), `docs/TESTING.md` ("Seeding a lead":
`scripts/seed.ts` stops writing the two columns), `docs/BUCKETS.md`.

## Not in this ticket

Anything still read by the code production runs.

## As built

Migration 045, `scripts/remove-moved-upgrade-check.ts` (38 checks). Beyond the ticket:

- **Every script checked, not only an active one** - none is active since 040, so
  checking only those would have dropped the lines unchecked. Production holds one,
  antibiotics', equal to its bucket's.
- **A lead's group is checked by id** against its first arrival's bucket's main group
  (by name only where it has no id): the old poller stored the group named exactly
  `EZT_GROUP`, and B21 filled the bucket's from the same name, so the ids match; a
  group renamed since keeps its id.
- **A lead with no arrival** - none with a conversation is left once they are filled
  in - stops it if it holds a source, createdAt or group.
- **`calls_ai_started_with_key`** in place of `calls_ai_key_only_when_started`: the one
  check says both. The relay's fallback for a call with no key went with it.
- **Intake stopped writing the four columns** (`takeIn`, B23 had kept them); its
  contact no longer carries the group. For the minute between `migrate` and `up` the
  old worker's intake fails on them - each contact stays in the main group and is
  taken in by the new worker (`DEPLOY.md`, "The deploy after Phase 8's").
- **The seed** writes a lead's source and createdAt on its arrival only, holding a
  source for a lead seeded with no conversation until its first arrival.
- **The upgrade checks whose rows hold what production never had** - a lead with a
  source and no conversation, a test script with lines of its own - stop at 044:
  045 rightly refuses those rows, and proves itself in its own check.
- **Found locally:** the laptop's database holds eight leads from 2026-10-08, made
  through the stand-in account, labelled with a group name the laptop's bucket does
  not use - 045 stops there, as designed. Production's leads all came through the
  real account.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
