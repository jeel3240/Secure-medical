# B16 · Readers per conversation

**Goal:** what a robot call did is read against its own conversation, so the first
bucket's call can never stop, or show up as, the second bucket's.

**Why:** survey and review, 2026-11-27:

- `phoneTookOverAtSql` and `phoneStoppedQuestionsAtSql` (`backend/src/db/lead-state.ts`)
  count robot answers and Seri's turns from **any** call of the lead after the
  conversation began - a late answer on the first bucket's call could stop the second
  bucket's questions (rule 2d);
- Admin > Leads' Call column and its `?call=` filter (`robotCallSql`,
  `backend/src/db/leads.ts`) read the lead's newest robot call, whatever its
  conversation - the new bucket's row would show the old bucket's result.

**Depends on:** B15 · **Size:** S · **Status:** Done 2026-11-29 - rule 2d, the Call column and the timeline read a robot call against its own conversation · **Deploy note:** none.

## Build

- `phoneTookOverAtSql` / `phoneStoppedQuestionsAtSql`: robot answers and Seri's turns
  only from calls whose `conversation_id` is that conversation. A lead **calling us**
  stays lead-wide: it is the person on the phone, whatever the bucket.
- `robotCallSql` and the Call filter: the newest robot call of the newest
  conversation; "none" when that conversation has had none.
- `backend/src/db/timeline.ts`: a robot call names its bucket.
- Stays lead-wide, and the code says so in a comment: a stop on a call blocks the
  number and suppresses **every** open conversation (`saveOutcome`,
  `db/auto-calls.ts`); a missed "yes" (`MISSED_YES_SQL`) is still owed to the person.

## Done when

- [x] `scripts/agent-sms-live-check.ts` (rule 2d): an answer on the first
      conversation's call after the second began does not stop the second; an incoming
      call still does.
- [x] `scripts/admin-leads-live-check.ts`: the Call column and filter follow the newest
      conversation; "none" for a new conversation with no call yet.
- [x] `scripts/timeline-live-check.ts`: a robot call names its bucket.

## Tests

The three live checks.

## Docs to update in the same commit

`docs/STATE-MACHINE.md` (rule 2d), `docs/ADMIN-LEADS.md` (the Call column),
`docs/AUTO-CALLS.md`, `docs/BUCKETS.md`.

## Not in this ticket

The dialler (B17).

## As built

- **`phoneTookOverAtSql(c)`** takes the conversation - an alias or the table's
  name, its `id`, `lead_id` and `created_at` - instead of a lead id and a start,
  and so does `phoneStoppedQuestionsAtSql(c)`. The robot's answers join their call
  and count only when its `conversation_id` is `c`'s; Seri's turns likewise; a lead
  ringing us stays the lead's, since `c` began. The reply flow, the lead card and
  the timeline read it; the card's conversation row now carries `lead_id`.
- **The Call column** (`db/leads.ts`): `CALL_COLUMN_CALLS`, the robot's calls whose
  conversation is their lead's newest - none of the lead's began after it - and
  `CALL_WORD`, what the column says of one. `robotCallSql(leadId)` is a lead's;
  `callFilterSql` filters a result from those calls at once, and Not called with
  `robotCallSql` per lead.
- **Speed, found by the gate.** The first version read the call of the newest
  conversation joined beside the lead (`c.id`): the filter could only drop a lead
  once its newest conversation was found, for every one of 50,000, and one call
  result went from 35 ms to 60. Finding the newest conversation inside the look-up
  was no better (an InitPlan per lead); finding the lead's call first and checking
  no newer conversation came 47. Filtering a result from the calls once - a few
  thousand rows - takes it to 17, Seri's call backs from 31 to 9; Not called and
  the first page are as before (`ADMIN-LEADS.md`, "How fast it is").
- **The timeline names a robot call's bucket only once the person has been in more
  than one** - the ticket said it names its bucket. B12's markers keep that rule,
  and a call is shown beside them: "Automated call · not interested · Weight loss".
  The bucket is the call's own conversation's, not the newest's. `systemEvents`
  returns whether to name, with its events.
- **Lead-wide, said in the code**: a stop on a call (`saveOutcome`) blocks the
  number and ends every open conversation; a missed "yes" (`MISSED_YES_SQL`) is
  owed to the person.
- **The case tested is a second conversation in the same bucket**, the first
  expired - the rule is the conversation's, and a second bucket's reply needs a
  whole second flow to answer "1" with. The first conversation's call is answered,
  and talked on to Seri, after the second began.
- **Not covered:** a second robot call for the newest conversation, while the first
  conversation's call still stands, cannot be placed until B17 drops the per-lead
  index; the Call column's case for it is B17's.
- **Counts:** `agent-sms-live-check` 49 to 53, `admin-leads-live-check` 73 to 78,
  `timeline-live-check` 46 to 49, `Timeline.test.tsx` 70 to 75.
- **Seen failing first:** twelve breaks, each failing a check - the robot's answers,
  or Seri's turns, from any of the lead's calls; a lead ringing us not counted; the
  Call column from the lead's newest call, then - in its final form - from any of
  its robot calls; a result filtered on every robot call; Not called read as no
  robot call ever; a call named with the newest conversation's bucket; a call
  always named, or never; the screen leaving the bucket off, or naming it on a
  person's call.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
