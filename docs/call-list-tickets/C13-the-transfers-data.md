# C13 · The transfer's data for a list customer

**Goal:** the reads and writes behind the transfer know a list customer: who is
being put through, the call taken by a rep with no claim, the bucket's lines, and a
list call counted while its ring is out.

**Why:** Jeel, 2026-12-14: press 1 puts them through to a rep; every rep busy, the
hold line (`CALL-LISTS.md`, "What a list call shares with Seri's"). The rules are
pure and take no lead (`planTransfer`, `planNobodyTook`, `holdGoesOn` in
`backend/src/core/call-script.ts`); what reads a lead is `transferContext`,
`takeTransfer` (through `takeCallWithLead`, `backend/src/db/claims.ts`), `inCallLock`
and the ring's parameters (survey, 2026-12-14). The review of 2026-12-14 found
`inCallLock` joins `leads`, so for a list call it finds nothing and does nothing.

**Depends on:** C02, C04, C05 · **Size:** M · **Status:** To do · **Deploy note:**
the transfer's code is shared with Seri's: the e2e and the transfer's live checks
prove hers unchanged.

## Build

- `backend/src/db/auto-calls.ts`:
  - `transferContext` returns the party - `{ kind: 'lead', lead, heldBy }` or
    `{ kind: 'list', customer: { id, firstName, phone, listId, listName }, heldBy:
    null }`;
  - `takeTransfer`: a list call - the call locked, `agent_id` written,
    `script_result` `transferred` if empty, the offer ended `taken`, and
    `call.transferred` naming the list customer; no claim, nothing on `leads`;
  - `inCallLock`: the call read with a `LEFT JOIN` to `leads` and to
    `list_customers`, `LockedCall` holding `leadId` or `listCustomerId` and the
    phone; `keepCallResult` and the other callers, Seri's, unchanged;
  - `listCallResult(callId, { result, key })` (new) - through `inCallLock`, in one
    transaction: `takenByVerdict` checked, then `script_result` written once and,
    with a key, `key_pressed` and `pressed_at` - so a verdict landing at the same
    moment sees the key, and never sends the voicemail over a "1"; for C15, C16
    and C17; `takenByVerdict` returned as `keepCallResult` returns it;
  - `transferContext`'s callers in `backend/src/api/twilio-webhooks.ts` - `planYes`,
    `offerTwiml`, `/auto/after` - narrowed to `kind === 'lead'` here, so this ticket
    compiles merged alone; C14 adds the list branch;
  - `missTransfer` and the hold line's end: a list call's `transfer_missed` - no
    queue (C05), the try settled at the call's end (C16).
- `backend/src/db/call-script.ts`: `loadCallLines` (`LINES_SQL`) reads a list call's
  hold, busy and voice lines from its list's bucket.
- `backend/src/db/presence.ts`: `TRANSFER_RINGING_SQL` counts a list call with key 1
  pressed, no agent and under way, as it counts Seri's `transfer_to_agent`.
- `backend/src/db/hold-offers.ts`: a held list customer offered to the next person
  free, as a held lead is - after every held lead: `waitingLeads` orders a lead's
  call first, then by `held_at`, so a lead's "yes" never waits behind a list
  customer (Seri first).

## Done when

- [ ] `backend/scripts/auto-calls-live-check.ts`: `transferContext` gives each kind;
      `takeTransfer` for a list call writes `call.transferred` with the list
      customer and no `lead.picked_up`; `inCallLock` locks a list call and a lead's;
      `listCallResult` writes once, and returns `takenByVerdict` after a machine
      verdict.
- [ ] `backend/scripts/call-script-live-check.ts`: a list call's lines are its
      bucket's.
- [ ] `backend/scripts/hold-offers-live-check.ts`: a lead held after a list customer
      is offered first; a held list customer is offered
      to the next person free and taken.
- [ ] `backend/scripts/presence-live-check.ts`: a list call ringing its transfer
      counts as ringing.

## Tests

Live checks: every change is a read or a write.

## Docs to update in the same commit

`docs/AUTO-CALL-TRANSFER.md` ("The transfer", "The hold line": a list customer's
data), `docs/AUDIT.md` (`call.transferred` for a list customer),
`docs/CALL-LISTS.md`.

## Not in this ticket

The webhooks and the TwiML (C14); the key that starts it (C15); the ring on screen
(C23).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
