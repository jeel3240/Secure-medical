# F13 · A detail kept mid-call

**Goal:** Seri can keep a detail - a name, an email, a number - while the call goes
on: a new action that does not end her session, written at once to an add-only
record of what she heard, and never taken for the session's ending.

**Why:** Every action she has ends the call: the conversation ends the session on
any accepted tool (`act`, `backend/src/ai/conversation.ts`), one tool per reply, the
brain yields a tool only when the call ends (`backend/src/ai/brain.ts`), and
`recordedHandoff` (`backend/src/ai/relay-store.ts`) takes the last action turn as
the ending. "Every call ends with exactly one" (`backend/src/ai/actions.ts`).

**Depends on:** F12 · **Size:** M · **Status:** Done 2026-12-26 - proved under As built · **Deploy note:** a migration
that adds a table; nothing writes it until F18.

## Build

- Migration (next number): `call_details_heard` - the call, `field`
  (`first_name`, `last_name`, `email`, `callback_number`), `value`, `confirmed`,
  `heard_at`; add-only (a trigger refuses UPDATE and DELETE).
- `backend/src/ai/actions.ts`: `save_detail {field, value, confirmed}`, a kind of
  action that is not an ending; `toHandoff` refuses any other field.
- `backend/src/ai/brain.ts`: yields `save_detail` mid-call when the policy decides it
  (F12), beside her line.
- `backend/src/ai/conversation.ts`: keeps a `save_detail` and goes on - the session
  not ended.
- `backend/src/ai/relay-store.ts`: `RelayStore.saveHeard` writes the row and its
  action turn; `recordedHandoff` and `resumeAiCall` skip `save_detail` turns.

## Done when

- [x] `ai/actions.test.ts`: `save_detail` for each field; an unknown field refused.
- [x] `ai/conversation.test.ts`: a `save_detail` kept and the call goes on; an
      ending after it still ends it.
- [x] `ai/brain.test.ts`: the action yielded mid-call with her line.
- [x] `backend/scripts/ai-agent-live-check.ts`: `saveHeard` writes the row and turn;
      `recordedHandoff` ignores it; the table refuses UPDATE and DELETE.
- [x] An upgrade check for the migration.

## Tests

Unit tests for the action, the brain and the conversation; a live check for the
store; the upgrade check.

## Docs to update in the same commit

- `docs/AI-AGENT.md` ("Her five actions": a sixth, not an ending), `docs/AI-BRAIN.md`,
  `docs/AI-RELAY.md` (an action mid-call), `docs/SCHEMA.md`, `docs/AUDIT.md`,
  `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

Filling a lead's or list customer's fields from it (F15).

## As built

2026-12-26. Migration 061, as the ticket, with these differences:

- **A `detail` event, not a tool**: the brain yields `{ type: 'detail' }` for each
  `save` move, before the reply's words; the conversation hands it to `heard` and
  goes on. Tools stay her endings alone, so nothing that reads an action - the
  session's end, `recordedHandoff`, a reconnect - ever meets a detail, and none of
  them needed to skip one.
- **`toDetail`** in `actions.ts` checks each one: the four fields, 1 to 200
  characters, trimmed.
- **No action turn and no activity row per detail**: `call_details_heard` is its own
  add-only record, as her turns are.
- **The brain's yield is proved end to end in F14**, once `understand` reads the
  acts that fill the slots; here the conversation is proved with a model that
  yields details.

Proved by:
- `actions.test.ts` (67): each field; never another, empty or too long;
- `conversation.test.ts`: a detail kept, nothing ended, the call going on - and an
  ending after it still ending;
- `ai-agent-live-check` (197): details kept in order, a refused field, add-only,
  her recorded ending untouched;
- `call-details-heard-upgrade-check` (11, new);
- every live check; the backend at 2,659, lint, types; the e2e at 273.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
