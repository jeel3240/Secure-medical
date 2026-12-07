# B12 · Timeline: arrivals and every conversation

**Goal:** a lead's timeline shows each time they arrived in a bucket, and the markers
of every conversation - not only the newest.

**Why:** `backend/src/db/timeline.ts`'s `systemEvents` builds "Lead received from X",
"scored", "agent took over", "phone took over" and "expired" from the **newest**
conversation only. With buckets, the first bucket's score and expiry would vanish from
the history the moment the second starts - and nothing may be lost from view.

**Depends on:** B09 · **Size:** S · **Status:** Done 2026-11-28 - each arrival and every conversation's markers on the timeline, proved against a person in two buckets · **Deploy note:** none.

## Build

- `db/timeline.ts`:
  - one event per arrival, from `bucket_arrivals`, replacing `lead_received`:
    "Arrived in Antibiotics · API"; a held arrival "Arrived in Weight loss · held -
    active in Antibiotics"; blocked, wrong number and mid-flow arrivals worded plainly;
  - the scored, agent-took-over, phone-took-over and expired markers for **every**
    conversation, each naming its bucket (its flow's).
- `frontend/src/components/Timeline.tsx`, `systemText`: the new wordings, short, in
  the timeline's existing style (no sentences shouted, no capitals).
- `frontend/src/pages/LeadTimelinePage.tsx`, `summarise`: unchanged unless a count it
  shows depends on the newest conversation only - then it says which.

## Done when

- [x] `scripts/timeline-live-check.ts`: a lead with two conversations in two buckets -
      both arrivals, both scored markers, the first one's expired marker, in time
      order; a held arrival; a lead with no arrival still shows "received" from
      `created_at`.
- [x] `frontend/src/components/Timeline.test.tsx`: each new wording.

## Tests

The live check; the frontend unit test.

## Docs to update in the same commit

`docs/TIMELINE.md` ("System events", and its "Not done" line this ticket fixes), `docs/FRONTEND.md`,
`docs/BUCKETS.md`.

## Not in this ticket

Messages grouped by conversation - texts stay one thread, the arrivals mark where each
bucket began; the bucket badges in the header (B30).

## As built

- **`systemEvents`** (`db/timeline.ts`) reads the arrivals, then every conversation
  with its flow's bucket, one query each, as the timeline reads every source. An
  `arrived` event per arrival - its bucket, `result`, source and, held, `activeIn`;
  `lead_received` only for a lead with no arrival, at its "Received" (B11's
  fallback, when its row was made).
- **A marker names its bucket only once the person has been in more than one** -
  the ticket had every marker name it. With one bucket, which is every lead today,
  "· Antibiotics" on every line would repeat what the arrival says. The server sends
  `bucket` then and null otherwise; `systemText` adds it when it is there.
- **An arrival shows its source whatever came of it** - the ticket's held example
  had none. Today an opted-out lead's first line says where it came from; a blocked
  arrival keeps that.
- **"Active in"** is the bucket of the person's newest conversation before the held
  arrival: the arrival does not record it, and B22's "active" (questions open, an
  agent holding, a callback, a review) is all about that conversation's person.
- **A score not yet finished stands at the last reply before the next conversation
  began** - otherwise the second bucket's replies would move the first one's score.
  No lower bound, as before: messages have no conversation, and a score above 0
  means a reply inside its own span.
- **Words** (`systemText`): "Arrived in Antibiotics · API"; "· held - active in
  Antibiotics"; "· number blocked"; "· closed as wrong number"; "· already
  answering"; a marker "· Weight loss" at its end. The workspace's conversation
  reads the same function. `summarise` (`LeadTimelinePage.tsx`) counts no system
  event, so it is unchanged. `FRONTEND.md` holds nothing on these lines -
  `TIMELINE.md` owns them - so it is unchanged.
- **Seed:** a conversation row takes `startedAt`, so the check's two conversations
  begin when their arrivals did.
- **Counts:** `timeline-live-check` 36 to 46 - the person in two buckets (seven), a
  lead with no arrival placed when its row was made, the first conversation keeping
  its score, an arrival before the opener at one instant. Three existing checks
  changed their expectation - `lead_received` to `arrived` twice, and the scored
  line read from the newest conversation. `Timeline.test.tsx` 64 to 70. The e2e's
  first-entry check reads `arrived` in Antibiotics; still 143.
- **Speed at 50,000 leads:** the timeline 3.5 ms, against 3.1 and 2.9 on `dev`
  (B11's runs) - two reads in place of one; every other screen as B11 left it.
- **Seen failing first:** eight breaks, each failing a check - markers from the
  newest conversation only; no bound on an unfinished score's reply; no arrival
  events; every marker named; none named; a held arrival naming the oldest bucket;
  an arrival not before the opener; no "received" for a lead with no arrival.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
