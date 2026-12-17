# C09 · The lines

**Goal:** every list has its seven lines and the name its calls give - the client's
words for the message and the ask, the voicemail in the same words - filled in for
each customer, and changeable with the words they replace kept.

**Why:** `CALL-LISTS.md`, "The lines"; Jeel, 2026-12-14: the message may change, the
steps do not. The client's message of 2026-12-14 gives the message and the ask, and
Jeel the voicemail in the same words, "I'll call you back tomorrow". The caller's
name is a person's, so it is typed at upload and kept in the database, never in the
defaults (CLAUDE.md, rule 8).

**Depends on:** C01 · **Size:** S · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** none.

## Build

- `backend/src/core/list-lines.ts` (new):
  - `ListLines` - `message`, `ask`, `formSent`, `voicemail`, `lastVoicemail`,
    `goodbye`, `formText`;
  - `DEFAULT_LIST_LINES` - the words in `CALL-LISTS.md`, "The lines", one for one;
  - `fillLine(line, { callerName, firstName, product, nextCall, link })` -
    `{caller_name}`, `{first_name}` (none: "there"), `{product}` (none: "past"),
    `{next_call}`, `{link}`;
  - `nextCallWords(now, hours)` - "tomorrow" when the next calling day
    (`hours.days`, in `hours.timeZone`) is tomorrow, else "on Monday" and so on;
  - `checkLines(lines, linkLength)` - each 1 to 500 characters; the ask names 1 and
    2; the form text holds `{link}` and no other placeholder - a name or a product
    from the file has no fixed length - and no other line holds `{link}`; no `{...}`
    but the five; the form text with the link at `linkLength` within
    `SEGMENT_LIMIT` (`backend/src/core/messages.ts`), so the text is checked once,
    when its words are saved, for every customer; else the fault and the line;
  - `linkLength(baseUrl)` - the base, `/f/` and 22 characters; `PUBLIC_URL` here,
    the form's own address from C17.
- `backend/src/db/call-lists.ts`: `changeLines(listId, lines, callerName, by)` -
  `list.lines_changed` with every line it changed, and the caller's name if it
  changed, from and to.
- `backend/src/api/call-lists.ts`: `PUT /:id/lines` - 400 `invalid_lines` with the
  fault, from any state.
- `backend/src/core/activity.ts`: `list.lines_changed`.

## Done when

- [x] `backend/src/core/list-lines.test.ts` (new): the defaults pass `checkLines`;
      each placeholder filled and missing; `nextCallWords` on a Thursday, a Friday
      and a Saturday in America/Phoenix and in a zone with daylight saving;
      `checkLines` on each fault, the form text one character over included, a
      form text holding `{first_name}`.
- [x] `backend/scripts/call-lists-live-check.ts`: `changeLines` keeps the old words
      in its record; unchanged lines record nothing.
- [x] `backend/src/api/__tests__/call-lists.test.ts`: `PUT /:id/lines`, good and bad.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("The lines": any word changed), `docs/AUDIT.md`
(`list.lines_changed`).

## Not in this ticket

Saying them on a call (C15, C16); sending the form text (C17); editing them on
screen (C20, C21).

## As built

2026-12-15. As the ticket, and:

- **The router is made here**, not in C07: `callListsRouter` in
  `backend/src/api/call-lists.ts`, mounted at `/api/call-lists` behind
  `requireAuth` and `requirePasswordChanged`, holds `PUT /:id/lines` alone; C07
  adds the upload and the reads to it.
- **The body** is `{ lines, callerName }`; each line trimmed, one left out read as
  empty. The caller's name is 1 to 50 characters, else 400 `invalid_caller_name`
  (`callerNameOf`, which C07 reuses).
- **Where the link is measured:** `PUBLIC_URL` from the Twilio settings; with
  calling not set up, an address of 60 characters (`formLinkBase`) so a text saved
  there still fits. C17 measures with the form's own address.
- **Faults** are `empty`, `too_long`, `ask_keys`, `unknown_placeholder`,
  `link_elsewhere`, `form_text_no_link`, `form_text_placeholder` and
  `form_text_too_long`; the first in the lines' order is the one given. The ask's
  keys are 1 and 2 as numbers on their own, so "12" names neither.
- **`readListWords`** reads a list's words, locked inside a transaction when asked.
- **A log event**, `call_list.lines_changed`, names what changed, never the words
  (`LOGGING.md`).
- **Proved:** 33 unit tests (`list-lines.test.ts`), 9 route tests, and
  `call-lists-live-check` 113 - the old words kept in the record, nothing recorded
  for nothing changed, the caller alone, any state.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
