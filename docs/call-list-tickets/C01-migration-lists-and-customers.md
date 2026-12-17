# C01 · Migration: lists and their customers

**Goal:** the database holds call lists, their customers and the customers' notes,
the tries setting and the server's switch, and an activity row can name a list
customer - nothing reads them yet.

**Why:** Jeel, 2026-12-14: list customers in a table of their own, not leads
(`CALL-LISTS.md`, "Data"); every row of the file kept, the file's values never
overwritten, lists and customers never deleted (rule 7). The switch keeps a deploy
of `dev` before C29 from ringing anyone (the tracker's rules).

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** additive - new
tables, a new nullable column, two new settings rows; the code before it reads none.

## Build

- **Migration** `backend/src/db/migrations/047_call_lists.sql` (the next free number
  when built), the header in the house style:
  - `call_lists`: `id`, `name` (1-100 characters, `call_lists_name_length`),
    `bucket_id` (not null, references `buckets`), `file_name`, `caller_name` (not
    null, 1-50 characters, `call_lists_caller_name_length`), the seven lines -
    `message`, `ask_line`, `form_sent_line`, `voicemail_line`,
    `last_voicemail_line`, `goodbye_line`, `form_text`, each not null - `state` (not
    null, default `draft`, `call_lists_state_known`: `draft`, `calling`, `paused`,
    `done`, `cancelled`), `created_by` (not null, references `users`), `created_at`,
    `started_at`, `done_at`.
  - `list_customers`: `id`, `list_id` (not null, references `call_lists`),
    `row_number` (not null; unique with `list_id`, `list_customers_one_per_row`), the
    file's values - `customer_id`, `first_name`, `email`, `phone_given`, `phone` (the
    number as read, E.164), `product` - then:
    - `set_aside` (`list_customers_set_aside_known`: `dnc`, `bad_number`,
      `duplicate`, `already_lead`, `other_list`);
    - `tries` and `not_placed` (each not null, default 0, at least 0),
      `next_try_at`;
    - `result` (`list_customers_result_known`: `reached`, `form_sent`,
      `form_filled`, `not_reached`, `stopped_dnc`, `stopped_lead`);
    - `status` (`list_customers_status_known`: `sms`, `email`, `remove`),
      `status_from` (`rep`, `form`), `status_by` (references `users`), `status_at`;
    - `email_checked` (the email confirmed), `email_checked_by` (references
      `users`), `email_checked_at`;
    - `form_code` (unique where set, `list_customers_form_code_key`),
      `form_expires_at`.
  - Named checks:
    - `list_customers_phone_read` - `phone` is null only for a bad number (C07
      writes `set_aside = 'bad_number'` in the insert itself, so the check holds row
      by row);
    - `list_customers_set_aside_never_called` - a set-aside row has no tries, no
      result and no form;
    - `list_customers_status_by_whom` - `status`, `status_from` and `status_at` are
      filled together, and `status_by` exactly when `status_from` is `rep`;
    - `list_customers_email_checked_by_whom` - the three email-check columns
      together;
    - `list_customers_form_whole` - `form_code` and `form_expires_at` together.
  - Triggers: `list_customers_file_kept` refuses an update to `list_id`,
    `row_number` or any of the file's values, and to `form_code` once set;
    `call_lists_never_deleted` and `list_customers_never_deleted` refuse every
    delete (`refuse_change()`, 006).
  - Indexes: `list_customers_due_idx` on `(list_id, not_placed, tries, row_number)`
    where `set_aside IS NULL AND result IS NULL`; `list_customers_phone_idx` on
    `phone`.
  - `list_customer_notes`: `id`, `list_customer_id` (not null, references
    `list_customers`), `author_id` (not null, references `users`), `body` (not
    null), `created_at`; add-only (`list_customer_notes_add_only`,
    `refuse_change()`).
  - `activity_log.list_customer_id` (references `list_customers`), with
    `activity_log_list_customer_idx` on `(list_customer_id, at)` where it is set.
  - `settings`: `list_call_tries` = `5` and `call_lists_on` = `false`, each
    `ON CONFLICT (key) DO NOTHING` (021's pattern).
- `backend/scripts/seed.ts`: `seedCallList(db, { name?, bucketKey?, state? })` and
  `seedListCustomer(db, listId, { phone, firstName?, ... })`, for every later check.

## Done when

- [x] `backend/scripts/call-lists-live-check.ts` (new): each named check refuses its
      bad row, named (`refusedBy`); the file's values and a set form code cannot be
      updated, a list or a customer cannot be deleted, a note cannot be changed; a
      good list, customers and a note go in; an activity row naming a list customer
      reads back.
- [x] `backend/scripts/call-lists-upgrade-check.ts` (new): 047 over 046's shape
      holding leads, calls and activity rows applies, and every existing row is as
      it was (`rowsOf`); `list_call_tries` is `5`, `call_lists_on` `false`.

## Tests

The live check and the upgrade check: this ticket is SQL only.

## Docs to update in the same commit

`docs/SCHEMA.md` (the three tables, `activity_log.list_customer_id`, the two
settings rows, "Columns with no check"), `docs/AUDIT.md` ("Add-only tables": the
notes, and the two never-deleted tables), `docs/WORKFLOW.md` ("Where the files
stand"), `docs/TESTING.md` (the seed helpers, under "Seeding a lead"),
`docs/CALL-LISTS.md` (Status In progress; "Data" points at `SCHEMA.md`).

## Not in this ticket

A call for a list customer (C02); the details and texts (C03); reading the file
(C06); the settings' readers (C08, C10, C11).

## As built

2026-12-15, migration `047_call_lists.sql`. As the ticket, but:

- **Stricter checks.** `list_customers_phone_read` holds both ways - no phone
  exactly for a bad number, so a bad number never carries one; and
  `list_customers_set_aside_never_called` covers calls not placed too. Three more
  named checks: `list_customers_tries_counted`, `list_customers_not_placed_counted`
  (each at least 0) and `list_customers_status_from_known` (`rep`, `form`). Every
  foreign key is named (`call_lists_bucket_fk`, `list_customers_list_fk`, ...), so
  `refusedBy` names it.
- **An index the ticket did not name:** `list_customer_notes_customer_idx` on
  `(list_customer_id, created_at)`, a customer's notes for their page (C22).
- **The seed:** `seedCallList(db, { name, bucket, state, createdBy })` - `bucket` a
  key or an id, as `seedLead`'s, and the uploader the seed's own agent unless
  named; `seedListCustomer` sets a `null` phone aside as `bad_number`, as the
  upload will.
- **An old check changed:** `one-calls-switch-upgrade-check` counted the
  migrations after 044 as two; three now.
- **Proved:** `call-lists-live-check` 69 checks, `call-lists-upgrade-check` 14;
  every live and upgrade check passes.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
