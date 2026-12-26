# F15 · What she heard fills the record

**Goal:** A detail Seri kept fills a lead's empty field - never a filled one; a list
customer's new email becomes a new version of their details, by Seri; her callback
is booked for the person; and one callback per missed call - an open missed-call
callback is closed, with its record, when she books hers.

**Why:** Jeel, 2026-12-26: "The AI saves what they say." Nothing may be lost
(`AUDIT.md`): a different name than the one we hold must not replace it. Today only
an agent saves a lead's name and email (`saveLeadDetails`,
`backend/src/db/lead-detail.ts`, the holder's id required); a list customer's
details take a rep or the form only (`list_customer_details_source_known`,
`list_customer_details_by_whom`, migration 049).

**Depends on:** F08, F13 · **Size:** M · **Status:** To do · **Deploy note:** a
migration that widens a check.

## Build

- Migration (next number): `list_customer_details` source `seri`, with no user (049's
  two checks widened).
- `backend/src/ai/relay-store.ts` `saveHeard` (F13), in the same transaction:
  - a lead's empty `first_name`, `last_name` or `email` filled - `lead.details_saved`
    with no actor, `by: 'seri'`, the call, what changed - by a Seri path beside
    `saveLeadDetails`; a field that holds a value left as it is;
  - a list customer's email, when it differs from their newest, as a new version -
    the other fields copied from the newest - by a Seri path beside `saveDetails`
    (`backend/src/db/list-customers.ts`), `list_customer.details_saved` by Seri; a
    name only in what she heard (the list's file is kept as uploaded).
- `backend/src/ai/after.ts` `afterSeri` and `backend/src/db/callbacks.ts`
  `bookAiCallback`: her `book_callback` booked for the lead or the list customer
  (F08); the note says they called us.
- `backend/src/db/callbacks.ts`: when hers is booked, an open `missed_call` callback
  for the same lead closed - `callback.done`, because Seri booked one - in her
  booking's transaction.

## Done when

- [ ] `backend/scripts/ai-agent-live-check.ts` (or a new `details-heard-live-check.ts`
      in `live-checks.sh`): a lead's empty email filled and recorded; a filled first
      name left, the heard one kept; a list customer's new email a new version by
      Seri, the same one not.
- [ ] `backend/scripts/callbacks-live-check.ts`: her callback for a lead and for a
      list customer; an open `missed_call` callback closed and recorded.
- [ ] An upgrade check for the migration.

## Tests

Live checks - every save is SQL in one transaction; the upgrade check.

## Docs to update in the same commit

- `docs/AI-AGENT.md` (what she keeps), `docs/PAY-PER-CALL.md` ("Name and email": Seri
  fills empty fields too), `docs/CALL-LISTS.md` (details by Seri), `docs/CALLBACKS.md`.
- `docs/SCHEMA.md`, `docs/AUDIT.md` (`lead.details_saved` and
  `list_customer.details_saved` by Seri; `callback.done` because Seri booked one),
  `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

Showing it (F16, F17). A hidden caller's number made a lead (F24).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
