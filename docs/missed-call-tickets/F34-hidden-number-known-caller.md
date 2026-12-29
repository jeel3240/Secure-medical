# F34 · A hidden number that is someone we hold

**Goal:** A hidden caller who gives Seri the number of someone we hold - a lead, a
list customer - is taken as a call from that number would be: once the number is
confirmed, their name is checked ("Am I speaking with Ana?") and an email we hold is
not asked for.

**Why:** Found on F29's walk, 2026-12-27, step 8. With the number hidden, the caller
gave their own - a lead with a first name and an email. Seri read it back, it was
confirmed and named the call to that lead (F24) - and she then asked "Can I have your
name, please?" and for the email: the intake had started for nobody and never learnt
who the number was. MISSED-CALLS.md: she asks only for what we do not hold.

**Depends on:** F24 · **Size:** S · **Status:** Done 2026-12-27 · **Deploy note:**
none.

## Build

- `backend/src/ai/relay-store.ts`: `whoHas(number)` - whom the number is, by
  `nameHiddenCaller`'s order (a lead first, else the newest list's customer): the
  first name and whether we hold an email; null for nobody, or a number no one could
  be. Read-only: the call is named only once the number is confirmed. On
  `RelayStore` as optional, so a fake store holds nobody.
- `backend/src/ai/brain.ts`: as a number is read back, `whoHas` asked once and kept
  on the record (`withNumberHolds`); failing, a warning and nobody.
- `backend/src/ai/policy.ts`: `IntakeSlots.numberHolds`; on the number confirmed, a
  first name held makes the name `to_check`, an email held makes the email done.
- `backend/src/ai/relay.ts`: the store's `whoHas` handed to the brain.

## Done when

- [x] `policy.test.ts`: someone held - name checked, then the time; held with no name
      or email, nobody, or a no to the read-back - as before.
- [x] `ai-agent-live-check`: `whoHas` - a lead ahead of a list customer with the same
      number, the newest list's customer, nobody, a number no one could be; the call
      still names nobody.
- [x] The end-to-end script's 29j: a hidden caller gives Rex's number - the call names
      his lead, she checks it is Rex, then the time, never the email.

## Tests

The policy's unit test, the live check and the e2e.

## Docs to update in the same commit

`docs/MISSED-CALLS.md`, `docs/AI-BRAIN.md`, `docs/AI-AGENT.md`, `docs/LOGGING.md`
(`ai_brain.number_unread`), `docs/TESTING.md`, this tracker.

## Not in this ticket

A name given on such a call that differs from the one held: kept in what she heard,
never saved over it (F15), as on any call.

## As built

- **Read as the number is read back**, before her words - one indexed read - so the
  caller's yes already finds it; `nameHiddenCaller` still names the call on that yes.
- Test numbers: `readPhone` reads only numbers a caller could have, so the live check's
  are 555s with a real exchange - its usual `+1555000…` are refused, as a caller's
  would be.
- Checks: backend 2797 tests, lint, tsc; `ai-agent-live-check` 207; e2e 319.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
