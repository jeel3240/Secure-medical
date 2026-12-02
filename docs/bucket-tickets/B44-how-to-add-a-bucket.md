# B44 · How to add a bucket

**Goal:** a written, tested way to add a bucket - the order, the migration, the pack,
the switches - so the second bucket (B47-B49) and every one after it is routine.

**Why:** Part 3's screens are later; until then a bucket is added by a reviewed change,
as flows are (`docs/FLOWS.md`, "How to add one").

**Depends on:** B43 · **Size:** S · **Status:** Done 2026-12-02 · **Deploy note:** none -
docs, a template, a live check and the `bucket` command's words.

## Build

A section in `docs/BUCKETS.md`, "How to add a bucket", in order:

1. The content from the client - the checklist in "What each new bucket needs".
2. A migration: the bucket row; its flow, questions and choices, the best answers
   reaching 100 (`FLOWS.md`); its missed-call text and line; its call lines - voicemail, link, stop (B50); no robot
   script; everything off. A commented SQL skeleton beside it,
   copied from the test bucket of B43.
3. Its EZ Texting group set on each environment - the command from B21.
4. Its Seri pack: a folder, the campaign, answers, products and playbook, its eval
   cases; registered; `knowledge_key` set in a migration.
5. The checks before each switch: texts - a test contact on the test account; Seri -
   her evals pass, then calls on the dev number.
6. The switches, one at a time, on Admin > Configuration: texts, then Seri and calls
   together - a bucket with no robot script calls only through her.

## Done when

- [x] The section reviewed against the test bucket: every step it names exists and
      works.
- [x] `docs/FLOWS.md` and `docs/AI-AGENT.md` point to it.

## Tests

None - a document, checked against B43's test bucket.

## Docs to update in the same commit

`docs/BUCKETS.md`, `docs/FLOWS.md`, `docs/AI-AGENT.md`, `docs/README.md` (the doc
table's "update when" for `BUCKETS.md`).

## Not in this ticket

The second bucket itself (B47-B49).

## As built

- **The section:** `BUCKETS.md`, "How to add a bucket" - the gate first, then the
  content, the migration, its groups, its pack, the tests before each switch and the
  switches. Its groups (step 3) and the texts switch (step 6) are named as not built -
  B21 and B26, waiting on the client - and are written when those are.
- **The template:** `docs/templates/BUCKET-MIGRATION.sql`, the migration a new
  bucket's is copied from - the bucket row with every column it must fill, each
  commented, and its flow, questions and choices, in `012`'s pattern. Not copied from
  the test bucket: B43's is made by `seedBucket`, antibiotics' lines with a prefix and
  a flow with no questions, which is no pattern for a migration. Instead it adds a
  made-up "Example" bucket, its words written out, and `docs/README.md`'s templates
  row lists it.
- **Built beyond the ticket - a live check for the template:**
  `scripts/bucket-template-live-check.ts`, 15 checks. It runs the template as it is,
  in one transaction as `migrate.js` runs a file. Then it checks that everything is
  off, there is no script, and the flow is the bucket's one. Its best answers reach
  exactly 100, and every text fits one segment. A lead gets its first question and is
  walked to 100 and HOT, and a no ends at 10 and LOW. Nothing is called, even with
  its calls on, and Seri's switch refuses it for want of a pack. So the template
  cannot drift from the database unseen: B13, or any change to what a bucket or flow
  row needs, fails it until the template is changed.
  Seen failing first: five breaks, each failing its check - points past 100, a hold
  line without `{place}`, the flow not active, calls on from the start, a reply too
  long for one segment.
- **Reviewed against the test bucket and the code:** every file, function, command
  and heading the section names exists. The `bucket` and `ai-agent` commands were run
  on a scratch database holding the template's bucket: calls on and off for it and
  for antibiotics, each one row in the activity log; Seri on refused with "no
  knowledge pack".
- **Built differently - Seri's switch before calls, not together.** With no robot
  script, calls switched on first place nothing. Switched on last, the calls switch's
  time (`calls_since`) is when its calls really begin.
- **Found - the gate was short:** a second bucket row stops Admin > Configuration as
  well as the poller (`onlyBucket` in `getAdminConfig`), until B31's picker. The
  tracker's gate listed neither the two-group read nor B31; it now lists both, and
  the live check holds both refusals, so the ticket lifting one changes it and the
  doc.
- **Found - the `bucket` command's words were wrong since B53.** Switching on calls
  for a bucket with no script, it said none of its leads is called until it has one;
  such a bucket is called through Seri. Now `noScriptNote` (`core/bucket-args.ts`,
  three unit tests) says her calls take it, or, with her off, names her command.
  `AUTO-CALLS.md`, "A bucket's switch".
- **The client's checklist** (`BUCKETS.md`) now also asks for the text sent for an
  unclear reply (`review_body`) and what a missed caller hears (`missed_call_speech`):
  both name the brand, and the migration cannot be written without them.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
