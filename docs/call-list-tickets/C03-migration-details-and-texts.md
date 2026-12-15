# C03 · Migration: a customer's details and texts

**Goal:** the database keeps every version of a list customer's details - from the
form or a rep - and the form's text, each never changed or deleted.

**Why:** Jeel, 2026-12-14: press 2 sends a text with a link to a form we build; its
answers saved on the customer, every submission kept (`CALL-LISTS.md`, "The form",
"Data"; rule 7). A list customer is not a lead, so the text cannot go in `messages`
(its `lead_id` is not null, and every lead's thread reads it).

**Depends on:** C01, C02 - its number, 049, follows C02's 048 · **Size:** S ·
**Status:** To do · **Deploy note:** additive - two new tables.

## Build

- **Migration** `backend/src/db/migrations/049_list_details_and_texts.sql`:
  - `list_customer_details`: `id`, `list_customer_id` (not null, references
    `list_customers`), `source` (not null, `list_customer_details_source_known`:
    `form`, `rep`), `user_id` (references `users`; set exactly for `rep`,
    `list_customer_details_by_whom`), `phone` (E.164), `email`, `street`, `apt`,
    `city`, `state` (two letters), `zip` (5 or 9 digits - a ZIP+4 stored without
    its dash), `contact_by` (`sms`, `email`; set exactly for `form`),
    `created_at`; each text 1 to 200 characters where set
    (`list_customer_details_lengths`); add-only
    (`list_customer_details_add_only`, `refuse_change()`); index on
    `(list_customer_id, created_at DESC)`.
  - `list_texts`: `id`, `list_customer_id` (not null, references `list_customers`),
    `body` (not null), `state` (not null, default `sending`,
    `list_texts_state_known`: `sending`, `sent`, `failed`, `blocked`),
    `ezt_message_id`, `created_at`; one per customer that has not failed
    (`list_texts_one_live_per_customer`, unique on `list_customer_id` where `state`
    is not `failed`) - a failed text stays, and a later press sends a new one
    (C17); a trigger lets an update change only `state` and `ezt_message_id`,
    `state` only away from `sending`; never deleted.

## Done when

- [ ] `backend/scripts/call-lists-live-check.ts`: each check refuses its bad row,
      named - a rep's details with no user, the form's with one, the form's with no
      `contact_by`, a bad state or ZIP, a second text for a customer while the first
      has not failed - and one allowed after a failed one; details cannot be
      changed or deleted; a text's body cannot be changed, its state not set back
      to `sending`.
- [ ] `backend/scripts/call-lists-upgrade-check.ts`: 049 over 048's shape, every row
      as it was.

## Tests

The live check and the upgrade check.

## Docs to update in the same commit

`docs/SCHEMA.md` (the two tables), `docs/AUDIT.md` ("Add-only tables"),
`docs/WORKFLOW.md` ("Where the files stand"), `docs/CALL-LISTS.md`.

## Not in this ticket

Sending the text (C17); the form (C18); a rep's details (C24).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
