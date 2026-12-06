# Adding a bucket

Until Part 3's screens, a bucket is added by a reviewed change, as a flow is
(`FLOWS.md`, "How to add one"): a migration, a knowledge pack, then the switches,
in this order - B44. The design it follows is `BUCKETS.md`, "What each bucket has"
in particular.

## Before you start

**Not on production yet.** On production's code a second bucket row stops the
poller (`MoreThanOneBucket`) and Admin > Configuration. On `dev` the two-group read
(B24) reads every bucket whose main group is set - a new bucket is read once a
person sets its group (step 3), never before - and the page picks a bucket (B31).
They reach production with the switch-over (B25), in Phase 8's deploy. The tracker's gate
([`bucket-tickets/README.md`](bucket-tickets/README.md), "The gate") lists all it
waits on. `scripts/bucket-template-live-check.ts` holds that a new bucket is not read
with no group set, and that Admin > Configuration shows it. Locally and in the
checks, a second bucket is fine.

**The content, from the client, in writing** - asked for early: waiting for it
usually takes longer than the building.

- [ ] The EZ Texting group its leads arrive in
- [ ] The text questions, the answer choices, the reply to each, what is sent for a reply that is none of them, and the points - the best answers reaching 100
- [ ] The voicemail message, the link to text and the stop wording
- [ ] The missed-call text, and what a caller hears when nobody answers
- [ ] For Seri: the brand and offer, approved answers to the questions people ask, and the product list

## Steps

1. **The content, in writing** - every item of "Before you start".
2. **The migration.** Copy [`templates/BUCKET-MIGRATION.sql`](templates/BUCKET-MIGRATION.sql)
   to the next numbered migration (`WORKFLOW.md`, "Migrations") and put the client's
   words in place of its made-up "Example" bucket's. It only inserts rows:
   - the bucket: its key and name, its missed-call text and line, and its call lines -
     the voicemail, the link text, the stop words and line; the hold and busy lines
     and the voice are antibiotics', with no brand in them;
   - its flow, questions and choices, its best answers reaching exactly 100 - every
     rule and check in `FLOWS.md`, "How to add one";
   - everything off, no knowledge pack.

   Every live check runs every migration on a new database (`TESTING.md`, "Live
   checks"), so a migration that does not apply fails them all. Walk a lead down each
   path of the flow through the real reply code, as `bucket-template-live-check.ts`
   walks the template's. That check runs the template as it is, so a change to the
   database the template no longer fits fails there first.
3. **Its EZ Texting groups** - built by B21. On each environment - dev and
   production read different groups, and a migration cannot know them:
   - its main group, made by the client on the account and named 16 characters at
     most, set by name on the server:
     `npm run bucket -- group <key> "<group name>"` (`cli/bucket.ts`). The name is
     matched exactly and kept with the group's id; refused for a name over 16, a
     group not on the account, or one another bucket holds. Recorded
     `bucket.group_set`;
   - its in-app group, "<main group> - In app" - nothing to do: the app finds or
     creates it before it first moves anyone (`ensureInAppGroup`, B24).

   Until its main group is set, health's `groups` check is degraded for the bucket
   (`LOGGING.md`, "Health endpoint"), and from B24 nobody is taken in for it.
4. **Its Seri pack**, in `backend/src/ai/` (`AI-KNOWLEDGE.md`, "Packs"):
   - a folder, `knowledge/<key>/`: antibiotics' four files copied, then every brand,
     offer, answer and product made the client's, with a version of its own -
     `AI-KNOWLEDGE.md`, "The campaign" and "The rules the files keep", say what each
     must hold;
   - its line in `PACKS` (`knowledge.ts`);
   - its own test cases, `evals/<key>/`, and their line in `OWN_CASES`
     (`evals/sets.ts`) - a pack without them fails the tests;
   - then a migration setting the bucket's `knowledge_key`, in the same deploy as the
     pack or a later one: the api refuses to start while a bucket names a pack it was
     not built with.
5. **Tested before each switch.**
   - Texts: a contact added to its group on the EZ Texting test account gets its first
     question, and each path scores as written - read by the two-group read once its
     group is set (B24); B45 does it for the test bucket.
   - Seri: her test sets pass for the pack - `npm run ai:eval:speak -- <key>` and
     `npm run ai:eval:understand -- <key>` (`AI-BRAIN.md`, "Tests") - then calls on the
     dev number, (480) 530-8582: she says the bucket's brand and offer, never another's.
6. **The switches, one at a time** - each a person's, each change in the activity log;
   on production by the commands in `DEPLOY.md`:
   - **Texts:** `npm run bucket -- texts <key> on` (B26), or the Texts card on
     Admin > Configuration (B32), once its group is set - the card refuses before:
     the next cycle takes in and texts everyone already waiting in its group,
     however long ago they were added - so it goes on when the client means its
     people to be asked.
   - **Calls:** `npm run bucket -- calls <key> on`, or the Calls card on Admin >
     Configuration's Calls tab, the bucket picked at the top (B31, B32). One switch
     since B58: every call is Seri's, so on, she calls its leads. Refused without
     its knowledge pack or her key - nothing changes. The switch's time is when its
     calls begin, and its leads already waiting are called after every bucket's new
     ones (`AUTO-CALLS.md`, "A bucket's switch").
   - **To stop its calls**, the same switch goes off; a call already going goes on.

## When it goes wrong

| What you see | What it means | What to do |
|---|---|---|
| Every live check fails at migrating | The new migration does not apply on a new database (`TESTING.md`, "Live checks") | Fix the migration; `scripts/live-checks.sh bucket-template` shows the template itself still fits |
| The api refuses to start after the deploy | A bucket names a knowledge pack the api was not built with | Ship the pack's code in the same deploy as the migration setting `knowledge_key`, or before it (step 4) |
| `npm run bucket -- group` refuses the name | Over 16 characters, not a group on the account - it names a near match when only the case differs - or a group another bucket holds | A name the client made on the account, exactly as there, 16 characters at most (step 3) |
| Health's `groups` check is Degraded for the bucket | Its main group is not set, or is gone from the account; nobody is taken in for it meanwhile | Set it, step 3 |
| Its calls switch refuses on | It has no knowledge pack, or the server has no OpenAI key | Step 4; the key is `ENVIRONMENT.md`'s `OPENAI_API_KEY` |
| Its group set, nobody taken in | Its texts are off - a new bucket's are | Step 6, texts |
| Its calls switched on, nobody called | Outside the calling hours, nobody taking calls, or `AUTO_CALLS` off - the dialler places calls only with someone free (`AUTO-CALLS.md`, "Traffic") | Wait for the hours, or switch "Taking calls" on |

## History

- 2026-12-06 · Step 6: one switch for its calls, Seri's - `npm run ai-agent` gone; refused on without a pack or her key · B58
- 2026-12-04 · Step 6: the texts and calls switches also on Admin > Configuration · B32
- 2026-12-03 · Step 6's texts: the command, built by B26 · B26
- 2026-12-03 · Written: split from `BUCKETS.md`, which had passed 600 lines (`DOCS.md`, rule 7) - what each new bucket needs from the client and how to add a bucket (B44), word for word; "When it goes wrong" gathered from the steps · docs split
