# F13 · A detail kept mid-call

**Goal:** Seri can keep a detail - a name, an email, a number - while the call goes
on: a new action that does not end her session, written at once to an add-only
record of what she heard, and never taken for the session's ending.

**Why:** Every action she has ends the call: the conversation ends the session on
any accepted tool (`act`, `backend/src/ai/conversation.ts`), one tool per reply, the
brain yields a tool only when the call ends (`backend/src/ai/brain.ts`), and
`recordedHandoff` (`backend/src/ai/relay-store.ts`) takes the last action turn as
the ending. "Every call ends with exactly one" (`backend/src/ai/actions.ts`).

**Depends on:** F12 · **Size:** M · **Status:** To do · **Deploy note:** a migration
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

- [ ] `ai/actions.test.ts`: `save_detail` for each field; an unknown field refused.
- [ ] `ai/conversation.test.ts`: a `save_detail` kept and the call goes on; an
      ending after it still ends it.
- [ ] `ai/brain.test.ts`: the action yielded mid-call with her line.
- [ ] `backend/scripts/ai-agent-live-check.ts`: `saveHeard` writes the row and turn;
      `recordedHandoff` ignores it; the table refuses UPDATE and DELETE.
- [ ] An upgrade check for the migration.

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

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
