# F07 · The database lets Seri be on any call, and come back

**Goal:** The database accepts Seri's part on a call to us and on a list customer's
call, marks a call Seri could take, and keeps a second Seri part on one call - her
comeback after a transfer nobody took - with its own start and end. Nothing writes
any of it yet.

**Why:** Seri answering where nobody did (`MISSED-CALLS.md`, "When Seri answers")
needs rows the database refuses today: `calls_ai_is_automated` (022) keeps her
columns to automated calls, `calls_list_call_not_seri` (048) off every list
customer's call, `calls_script_result_automated` (014) a result to automated calls.
Her one set of columns cannot hold a second part: `endAiCall` needs
`ai_ended_with IS NULL` (`backend/src/ai/relay-store.ts`).

**Depends on:** - · **Size:** S · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** a migration
that only adds and widens - the code before it runs on it unchanged.

## Build

- Migration (next number):
  - `calls_ai_is_automated` widened: Seri's columns on an automated call or a call
    to us (`direction = 'inbound'`);
  - `calls_list_call_not_seri` dropped; the list call's other checks stay
    (`calls_list_call_no_conversation`, `calls_try_settled_only_list`,
    `calls_one_list_call_under_way`);
  - `calls_script_result_automated` widened: a result on any call to us handed to
    Seri - her goodbye path writes one even when her relay never started
    (`goodbyeTwiml`, `backend/src/api/twilio-webhooks.ts`);
  - `calls.seri_ready_at`: when the call was found one Seri could take - set by
    F18, F19, F22, F23; what tells the next-day call (F25) a Phase 11 call from an
    older one;
  - `calls.ai_back_at` and `calls.ai_back_ended_with`: her comeback's start and end,
    the start only after her first part ended, at most one;
  - `ai_ended_with` and `script_result`'s fixed lists widened only by the ticket
    that first writes a new value.
- The header says what each change allows and that nothing writes it yet.

## Done when

- [x] `backend/scripts/seri-any-call-upgrade-check.ts` (new): over the database
      before it, every row unchanged; afterwards a call to us and a list customer's
      call take Seri's columns, a comeback before her first part ended refused.
- [x] `scripts/live-checks.sh`: every live check passes on it.

## Tests

The upgrade check - the migration is the whole ticket.

## Docs to update in the same commit

- `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

The relay taking those calls (F09, F10); what Seri heard (F13); a list customer's
callback (F08).

## As built

2026-12-26. Migration 059, as the ticket, with these differences:

- **The checks are renamed for what they say**: `calls_ai_on_automated_or_inbound`
  in place of `calls_ai_is_automated`, `calls_script_result_automated_or_seri` in
  place of `calls_script_result_automated`; `calls_seri_ready_not_outbound`,
  `calls_ai_back_after_first`, `calls_ai_back_ended_after_back` and
  `calls_ai_back_ended_with_known` are new.
- **A call to us takes a result only once marked `seri_ready_at`**, so the goodbye
  path of a call handed to Seri can write one whether her relay started or not.
- **Three live checks named the old constraints** and were brought to the new rule:
  `ai-agent-live-check` (an agent's call still refused, by the new names; a list call
  of hers now allowed, her streak still her lead calls until F09) and
  `calls-live-check` (a list call of Seri's allowed, rolled back).

Proved by:
- `seri-any-call-upgrade-check` (16, new): before 059, Seri refused on a call to us
  and a list call; after, every call as it was, each new rule;
- every live check; the backend at 2,633, types.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
