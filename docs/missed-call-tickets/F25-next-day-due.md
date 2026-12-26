# F25 · Who is due a next-day call, and when

**Goal:** One rule says who is due Seri's next-day call and from when: a person whose
call Seri could take (`seri_ready_at`), who gave no time to call back, and to whom
nobody has got back since - from the next calling day at about the time of day they
called; one per person at a time, once per missed call; never a call from before
this phase.

**Why:** Jeel, 2026-12-26: "If the caller hangs up before giving their details,
don't send them a text. Instead, the AI calls them back the next day." Nothing picks
such a person today: `leadsToCall` (`backend/src/db/auto-dial.ts`) leaves out any
lead who called us, and `calls_one_automated_per_conversation` (030) allows one
automated call per conversation. Keyed on `seri_ready_at` (F07), so old missed calls
never come due at once on the deploy.

**Depends on:** F20 · **Size:** M · **Status:** To do · **Deploy note:** a migration
that adds a column and narrows an index's reach; nothing is placed until F26.

## Build

- `backend/src/core/call-back-day.ts` (new), pure:
  - `nextDayCallFrom(calledAt, hours)`: the next calling day after the call's day
    (the days and hours of `readCallHours`, `backend/src/db/call-script.ts`), at the
    call's time of day, moved inside the hours;
  - `dayWords(calledAt, now, timeZone)`: "yesterday", or "on Friday", in the person's
    zone (`leadTimeZone`, `backend/src/ai/callback-time.ts`); never a time.
- Migration (next number): `calls.call_back_of` - the call it returns, a foreign key
  to `calls`, unique where set (one next-day call per missed call), only on an
  automated call; `calls_one_automated_per_conversation` leaves next-day calls out.
- `backend/src/db/lead-state.ts`: `nobodyGotBackSince` exported.
- `backend/src/db/call-backs-due.ts` (new): `callBacksDue(limit)` - per person, their
  newest call with `seri_ready_at` and no callback booked from it: a call to us
  missed (Seri hung up on, or the caller gone before she answered), a list
  customer's 1 or Seri's own transfer nobody took; nobody got back since
  (`nobodyGotBackSince` for a lead; the card's rule for a list customer); a call
  permission (`MAY_CALL_SQL`); not on the DNC list; no next-day call for it yet; no
  robot retry already due for a list customer; its time come. Oldest first.

## Done when

- [ ] `core/call-back-day.test.ts`: Monday's call - Tuesday at the same time;
      Friday's - Monday; after hours - the next day's first hour; Saturday's -
      Monday; "yesterday" and "on Friday" across zones and midnight.
- [ ] `backend/scripts/call-backs-due-live-check.ts` (new, in `live-checks.sh`):
      each kind of call due; not before its time; not without `seri_ready_at`, with a
      callback booked, after someone got back, on the DNC list, without a call
      permission, with a robot retry due, or after its next-day call; three missed
      calls from one person - one due.
- [ ] An upgrade check for the migration: every call as it was; a second next-day
      call for one missed call refused.

## Tests

The rule's unit tests; the live check for the SQL; the upgrade check.

## Docs to update in the same commit

- `docs/AUTO-CALLS.md` ("When a lead is called": the next-day call),
  `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/DEPLOY.md`, `docs/TESTING.md`.

## Not in this ticket

Placing it (F26), what she says (F27), the voicemail (F28).

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
