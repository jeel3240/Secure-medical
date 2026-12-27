# F28 · The voicemail with the day

**Goal:** A next-day call that reaches a machine leaves the bucket's next-day
voicemail, with the person's first name and the day they called, and no offer - a
list customer's included.

**Why:** Jeel, 2026-12-26: if nobody answers, leave a voicemail; its words drafted in
`MISSED-CALLS.md`, "The next-day call", and checked by Jeel the same day. Today the voicemail is
chosen in `/auto/amd` (`backend/src/api/twilio-webhooks.ts`): a list call's line
first (`listSaid`), else the bucket's one line (`voicemail_body`) with only
`{callback_number}` to fill (`voicemailLine`, `backend/src/core/call-script.ts`).

**Depends on:** F26 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:** a migration that adds a column and fills
antibiotics' line.

## Build

- Migration (next number): `buckets.call_back_voicemail_body` - antibiotics' line as
  Jeel checked it, with `{first_name}`, `{called_day}` and `{callback_number}`, the
  greeting without a name when there is none; a default, or every insert of a bucket
  updated (`backend/scripts/seed.ts`, the upgrade checks that insert buckets,
  `docs/templates/BUCKET-MIGRATION.sql`).
- `backend/src/core/call-script.ts` `voicemailLine` (or a filler beside it): the new
  placeholders filled, the number read digit by digit as today.
- `backend/src/api/twilio-webhooks.ts` `/auto/amd`: a next-day call (`call_back_of`
  set) gets this line - decided before `listSaid`, so a list customer's next-day call
  does not leave the list's line; every other call as today.
- Admin > Configuration shows it, read-only, with the call lines
  (`backend/src/db/admin-config.ts`).

## Done when

- [x] `core/call-script.test.ts`: with a name and without; "on Friday" and
      "yesterday"; the number as digits.
- [x] `api/__tests__/auto-call-webhooks.test.ts`: a next-day call's machine - this
      line, a list customer's too; Seri's own call and a list call - today's lines.
- [x] `backend/scripts/bucket-template-live-check.ts` and an upgrade check:
      antibiotics' line filled; every bucket has one.

## Tests

The filler's unit test; the route test; the template live check and the upgrade
check.

## Docs to update in the same commit

- `docs/AUTO-CALLS.md` ("Voicemail"), `docs/ADMIN.md`, `docs/ADD-A-BUCKET.md` (the
  line a new bucket needs), `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md`,
  `docs/TESTING.md`.

## Not in this ticket

Seri's own voice on a voicemail (`MISSED-CALLS.md`, "Not done").

## As built

- **Migration 066**: `call_back_voicemail_body`, not null with a default that names
  no brand - so no insert of a bucket breaks - and
  `buckets_call_back_voicemail_has_number`; antibiotics' set to the line Jeel checked.
  The template and `bucketInsertSql` (`scripts/seed.ts`) write their own.
- **`callBackVoicemailBody`** (`core/call-script.ts`, new): `{first_name}` or, with
  none, its space dropped - "Hi," - and `{called_day}`; the number is
  `voicemailLine`'s as before.
- **`/auto/amd`**: `callBackPerson` (`db/auto-calls.ts`, new) first - a next-day
  call's name (`cleanFirstName`), phone and the call it returns; its line with
  `dayWords` in their zone; else the list's line, else the bucket's, as before.
- **Admin > Configuration**: "Next-day voicemail" among the call lines, read-only
  (`ownLines`); the page lists them as the API gives them, so no frontend change.
- Checks: `call-script.test.ts` and the webhook tests 244, `bucket-template-live-check`
  17, `next-day-voicemail-upgrade-check` 8.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
