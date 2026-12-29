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

**Depends on:** F08, F13 · **Size:** M · **Status:** Done 2026-12-26 · **Deploy note:** a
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

- [x] `backend/scripts/ai-agent-live-check.ts` (or a new `details-heard-live-check.ts`
      in `live-checks.sh`): a lead's empty email filled and recorded; a filled first
      name left, the heard one kept; a list customer's new email a new version by
      Seri, the same one not.
- [x] `backend/scripts/callbacks-live-check.ts`: her callback for a lead and for a
      list customer; an open `missed_call` callback closed and recorded.
- [x] An upgrade check for the migration.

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

- **The rule is pure** - `backend/src/core/heard-details.ts` (`leadFill`,
  `customerEmail`, `heardIsHeld`), with its unit tests - and `saveHeard`
  (`backend/src/ai/relay-store.ts`) is now one transaction: the detail kept, then
  `fillLeadFromHeard` (`backend/src/db/lead-detail.ts`) or `saveHeardEmail`
  (`backend/src/db/list-customers.ts`).
- **Two rules the ticket did not spell out**, each a technical call:
  - **An email fills only once read back and confirmed.** She reads every email
    back (F12), and one not yet confirmed may still be corrected - filling it early
    would leave the corrected one with no empty field to fill. A name is never read
    back, so it fills as heard.
  - **Only the person we hold.** Once the first name heard on the call is not the
    one we hold - "No, this is her husband, Mark" - neither a lead's last name or
    email nor a list customer's email is filled from that call. So a nickname
    ("Cal" for "Calvin") fills nothing either; what she heard is kept for the agent
    (`MISSED-CALLS.md`, "Not done").
  - Only what an agent could have typed (`checkLeadDetails`): a name up to 100
    characters, an email of the usual shape.
- **Migration 062** widens only `list_customer_details_source_known`: the other
  check named in the Build, `list_customer_details_by_whom`, already holds for a
  version with no user. It adds `call_id`, set exactly for Seri's
  (`list_customer_details_seri_names_its_call`), so each version names where it came
  from - the form, a rep, or her call.
- **A list customer's version by Seri** copies their newest version's phone and
  address; with none, the file's phone.
- **Shown where it would have read wrong:** the customer's page labels the version
  "From Seri's call", not "Saved by a rep"; the history reads "Details saved · email ·
  from Seri's call"; the results file's Details From reads "Seri" (`listResults`).
  What she heard, on the pages, is still F17's.
- **The callback:** `afterSeri` needed no change - the note saying they called us is
  F12's (`book` in `policy.ts`), and carrying the booking out on a call to us, lead or
  list customer, is F18's (`keepCallResult`). `bookAiCallback` closes the lead's open
  `missed_call` callback in its own statement: `callback.done` by nobody, `because:
  'seri_booked'`, `bookedCallbackId`; a Twilio retry closes nothing more; an agent's
  own booking stays open.
- **Checks:** `details-heard-live-check` (23), `callbacks-live-check` (39),
  `details-by-seri-upgrade-check` (14); all 64 live checks pass.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
