# F45 · Her own voice not heard as the caller's; the words of a time and an email listened for

**Goal:** Seri's own voice coming back from a caller's speaker neither cuts her off
nor reaches us as their words, and the words a caller gives her on a call to us - a
day, a month, an hour, an email's parts - are heard better on phone audio.

**Why:** Found on F29's walk, 2026-12-28. Most of the walk's trouble was hearing, not
understanding: what Twilio's speech to text sent was wrong before her brain saw it.
Her greeting was cut off at "Thanks for calling eDrugstore" by "Thanks for calling." -
her own voice from the caller's speaker - on six calls (1753, 1757-1761); "busy right
now" came back as "Indy right now". And words were garbled: "ten" as "Payne" (1754),
"January tenth at eleven" as "Ten year return at eleven" (1762). Her brain asked again
or read back each time - the read-back caught the mistakes - but the caller heard her
cut off and asked again and again. Twilio has a setting for the first,
`echoPromptFiltering` (off by default), and `hints`, which Deepgram's Flux takes as
key terms, for the second.

**Depends on:** F19 · **Size:** S · **Status:** Done 2026-12-28 - heard on the walk
next · **Deploy note:** none - each call's TwiML carries them from the deploy.

## Build

- `backend/src/ai/relay-messages.ts`: `RELAY_SETTINGS` gains `echoPromptFiltering:
  'true'` and `hints` - `HINTS`: the months, the weekdays, "tomorrow", "noon", "AM",
  "PM", "dot com", "dot net", "dot org", Gmail, Yahoo, Hotmail, Outlook, iCloud. No
  campaign's words (B38). Every call with Seri has them - her own calls too.

## Done when

- [x] `twilio.test.ts`: her TwiML carries both.
- [x] `ai-agent-live-check` 207; `npm run e2e` 327.
- [ ] On the walk: a call on speaker - her greeting not cut off; a date said - heard
      right, or said back for them to correct.

## Tests

The TwiML test, the live check, the end-to-end script, and the walk on the dev number.

## Docs to update in the same commit

`docs/AI-RELAY.md` ("The settings"), `docs/MISSED-CALLS.md`, `docs/TESTING.md`, this
tracker.

## Not in this ticket

- Another speech model or provider: Flux was chosen for waiting for the end of a
  thought (A02); `nova-3` cut sentences in half. Looked at only if the walk still
  hears badly.
- A guard in our code against her own words: Twilio's filter matches by the voice's
  word timings, which our code does not have.
- The greeting made uninterruptible (`welcomeGreetingInterruptible`): a caller who
  starts talking early would be talked over.

## As built

- As built above.
- Checks: backend 2841 tests, lint, both tsc; `ai-agent-live-check` 207; e2e 327.

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
