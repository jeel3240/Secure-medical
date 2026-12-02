# B51 · Seri failing on a bucket with no script

**Goal:** when Seri fails during a call on a bucket with no robot script, she says one
goodbye line, the call ends, and the lead goes to the top of the agents' queue - no
script to fall back to.

**Why:** Jeel, 2026-11-27: new buckets have no robot script. Today when Seri fails
(OpenAI slow or failing mid-call), `/auto/ai-after` hands the live call to the
script's first question (`backend/src/ai/after.ts`, `AI-AGENT.md`, "Limits and
backups"). With no script, the lead must not be dropped - a person calls them instead.

**Depends on:** B15, B18, B35, B53 · **Size:** S · **Status:** Done 2026-12-02 - the goodbye's words approved by Jeel the same day · **Deploy note:**
none - it acts only on a bucket with no script, and antibiotics has one.

## Build

- `backend/src/ai/after.ts` (`afterSeri`, the fallback branch): when the call's bucket
  has no active robot script -
  - one goodbye line, shared by every bucket, its words approved by Jeel in this
    ticket's PR (in the house style: short, no promise of a time);
  - the call ends;
  - a call back open to everyone, due now, through `bookAiCallback`
    (`backend/src/db/callbacks.ts`), its note saying Seri's call dropped - so the lead
    is first in the queue as a due call back (A16) and the first agent to pick them up
    takes it;
  - recorded as today: `ai_ended_with = 'fallback'`, with why.
- Antibiotics - a bucket with a script - is unchanged: the script takes over, as today.
- The goodbye line in `backend/src/ai/relay-messages.ts` beside the relay's other fixed
  lines.

## Done when

- [x] `src/ai/after.test.ts`: no script - goodbye, end, call back due now; with a
      script - the script's first question, as today.
- [x] `src/api/__tests__/auto-call-webhooks.test.ts`: `/auto/ai-after` on a
      script-less bucket's failed call.
- [x] `scripts/ai-agent-live-check.ts`: the call back written, open to everyone, due
      now, with its note; the fallback recorded.
- [ ] `npm run e2e` (B43): OpenAI failing mid-call on the test bucket - B43's, with its test bucket.

## Tests

As above.

## Docs to update in the same commit

`docs/AI-AGENT.md` ("6. Limits and backups"), `docs/CALLBACKS.md` ("Seri's call
backs"), `docs/QUEUE.md`, `docs/BUCKETS.md`.

## Not in this ticket

OpenAI down before a call - the dialler already waits (A17; per bucket, B41).

## As built

- **`afterSeri(handoff, hungUp, scripted)`** (`ai/after.ts`): a fallback with the lead
  on the line and no script gives `goodbye` - the line to say, and the call back's
  note. With a script, the script as before; the lead gone, nothing either way, as a
  lead who hangs up on the script.
- **The words, approved by Jeel on 2026-12-02:** the goodbye, `NO_SCRIPT_GOODBYE` - "Sorry,
  we're having trouble on this line. Someone from our team will call you back. Have
  a great day!" - the same for every bucket, no brand, no time promised; and the
  call back's note for the agent, `DROPPED_CALLBACK_NOTE` - "Seri's call dropped -
  call them back."
- **Built differently - where the goodbye lives:** `ai/after.ts`, beside the script's
  "Sorry about that.", not `relay-messages.ts`. Twilio says it once her session has
  ended, in the bucket's voice (`buckets.voice`, B53), as the script's sorry is - the
  relay never says it.
- **`/auto/ai-after`** (`api/twilio-webhooks.ts`): for a fallback it reads the call's
  script first, to know which follows. On `goodbye` it books before anything else -
  the lead must not be lost: `keepCallResult` with `callback_booked` and the call back
  in one transaction (`bookAiCallback`): due now, in the calling hours' zone, open to
  everyone - nobody holds a lead the robot calls - with its note; logged
  `auto_call.callback_booked` with `because: 'seri_failed'`. Then the goodbye in the
  bucket's voice, and the call ends. No lines for the call: booked all the same, the
  call ends quietly. The voicemail message has the call: nothing said. Twilio asking
  again: said again, booked once (`callbacks_one_per_ai_call`).
- **Built differently - the call's result:** `callback_booked`, not left for the
  call's end to settle as `hung_up`: the lead did not hang up, and the booking is
  saved with the result or not at all. Admin > Leads' Call column reads Callback
  booked; its doc says it may be this.
- **Recorded as today:** `ai_ended_with = 'fallback'` with why, by the relay or by
  this route when Twilio's side failed (A12); the booking `callback.booked`, the
  system's, `via: 'seri'`.
- **Antibiotics unchanged:** it has a script, so the script takes the call as before.
- **Counts:** `after.test.ts` 17 to 22; the webhook test 156 to 161, two of its old
  tests - a failed call with no script hanging up quietly - now the goodbye; jest
  2200 to 2210; `ai-agent-live-check` 162 to 168 - the call back open to everyone,
  due now, its note, the result and the fallback, first in the queue as a due call
  back, booked once. Every live and upgrade check, 36, passes; the e2e 144 of 144 -
  its step for this is B43's, on its test bucket; the Docker build.
- **Seen failing first:** 13 breaks, each failing a check - a fallback with no script
  handed to the script all the same; a goodbye with the lead gone; a time promised, or
  a brand named, in the goodbye; no call back booked; one due later, not now; another
  result; nothing booked when the call has no lines; the goodbye not said; the script
  never read for a fallback; the voicemail message ignored; the booking not logged as
  hers; another note.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
