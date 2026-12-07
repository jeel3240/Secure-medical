# B26 · Texts switch per bucket

**Goal:** each bucket's texts can be switched off and on. While off, its group is left
alone; switching on texts everyone who waited.

**Why:** a new bucket starts with everything off (`BUCKETS.md`, "What each bucket
has"); decision of 2026-11-27: switching on texts everyone waiting, however long ago
they arrived ("Switching a bucket on").

**Depends on:** B24 · **Size:** S · **Status:** Done 2026-12-03 · **Deploy note:**
additive (043); antibiotics' texts on, so nothing changes for it.

## Build

- **Migration:** `buckets.texts_on BOOLEAN NOT NULL DEFAULT false`; antibiotics `true`.
- `pollOnce`: a bucket with texts off is not read - people wait in its group.
- The opener retry and the resend (`db/openers-never-sent.ts`,
  `worker/send-waiting-openers.ts`): never a conversation of a bucket with texts off.
- `backend/src/db/buckets.ts`, `switchTexts(bucketId, on, by)`: under an advisory lock,
  a no-op when unchanged, otherwise the update and `bucket.switched` (`which: 'texts'`,
  `from`, `to`, `via`, the actor for the website) in one transaction - the model is
  `switchAiAgent` (`ai/settings.ts`).
- `npm run bucket -- texts <key> on|off`, as `npm run ai-agent` does - added to the
  `bucket` command (B21; created here if B21 is not built yet). The Admin button is
  B32.

## Done when

- [x] `scripts/poller-live-check.ts`: an off bucket's group not read; switched on, the
      next read texts everyone waiting, the oldest included.
- [x] `scripts/retry-openers-live-check.ts`: an off bucket's failed opener not
      retried.
- [x] `scripts/activity-live-check.ts`: `bucket.switched` recorded, not when unchanged.
- [x] A unit test for the command's arguments.

## Tests

The live checks and the unit test.

## Docs to update in the same commit

`docs/POLLER.md`, `docs/AUDIT.md`, `docs/LOGGING.md`, `docs/SCHEMA.md`, `docs/WORKFLOW.md`, `docs/BUCKETS.md`.

## Not in this ticket

The Admin button (B32).

## As built

- **The bucket's row is locked, not an advisory lock** - as `switchCalls` does, to
  the same effect: two switches at once take turns, one record between them.
- **An off bucket is not read at all**: no `poll.tick` line for it, and its
  switch-over (B25) waits too. Reading it and holding people back one by one would
  take them in and move them with no text, so switching on would find nobody;
  left in the group, they are all there when it goes on.
- **The retry and the resend leave it alone in their one definition**
  (`findOpenersNeverSent`): a first question that never went out waits, and is
  retried when the texts go back on if still inside its day; past that, only the
  resend, by hand.
- **Switching off stops people being taken in, not a conversation already going** -
  its replies are answered, as a call already going goes on when calls are
  switched off. Not in the ticket; said in `BUCKETS.md`, "Switching a bucket on".
- **The command says more**: switched on with no group set, that nobody is read
  until one is; on a server where sending is off (`EZT_SEND_GROUP`), that nothing
  goes out either way.
- **`seedBucket` makes a bucket with its texts off**, as a new bucket is; the checks
  that read a second bucket switch it on, and the end-to-end script switches its
  test bucket's on with `switchTexts`, after seeing it left alone.
- `texts-switch-upgrade-check` proves 043: antibiotics on, every other bucket off,
  nothing else changed.
- Tests: 2171 unit tests (5 new), all 42 live checks - the poller's 55, the retry's
  50, the resend's 51, the activity check's 93, the new upgrade check's 7 - and the
  e2e, 217 checks; `docker compose build api worker`.

---

Design: `docs/BUCKETS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
