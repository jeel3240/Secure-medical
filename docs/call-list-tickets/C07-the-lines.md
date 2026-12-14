# C07 · The lines

**Goal:** every list has its six lines - defaults until the client's words arrive -
filled in for each customer, and changeable with the words they replace kept.

**Why:** `CALL-LISTS.md`, "The lines"; Jeel, 2026-12-14: the message may change, the
steps do not; press 9 to stop.

**Depends on:** C01 · **Size:** S · **Status:** To do · **Deploy note:** none.

## Build

- `backend/src/core/list-lines.ts` (new):
  - `ListLines` - `message`, `ask`, `stop`, `voicemail`, `lastVoicemail`,
    `goodbye`;
  - `DEFAULT_LIST_LINES`, placeholders until the client's words:
    - message - "Hi {first_name}, we're calling about your past {product} order,
      to ask how you'd like to hear from us.";
    - ask - "To talk to someone now, press 1. To stop these calls, press 9.";
    - stop - "Thank you. You won't get these calls again. Goodbye.";
    - voicemail - "Hi {first_name}, we called about your {product} order. We'll
      call you again {next_call}. Thank you.";
    - last voicemail - "Hi {first_name}, we called about your {product} order.
      Thank you, and goodbye.";
    - goodbye - "Thank you for your time. Goodbye.";
  - `fillLine(line, { firstName, product, nextCall })` - `{first_name}` (none:
    "there"), `{product}` (none: "past"), `{next_call}`;
  - `nextCallWords(now, hours)` - "tomorrow" when the next calling day
    (`hours.days`, in `hours.timeZone`) is tomorrow, else "on Monday" and so on;
  - `checkLines(lines)` - each 1 to 500 characters; the ask names 1 and 9; no
    `{...}` but the three; else the fault and the line.
- `backend/src/db/call-lists.ts`: `changeLines(listId, lines, by)` -
  `list.lines_changed` with every line it changed, from and to.
- `backend/src/api/call-lists.ts`: `PUT /:id/lines` - 400 `invalid_lines` with the
  fault, from any state.
- `backend/src/core/activity.ts`: `list.lines_changed`.

## Done when

- [ ] `backend/src/core/list-lines.test.ts` (new): each placeholder filled and
      missing; `nextCallWords` on a Thursday, a Friday and a Saturday in
      America/Phoenix and in a zone with daylight saving; `checkLines` on each fault.
- [ ] `backend/scripts/call-lists-live-check.ts`: `changeLines` keeps the old words
      in its record; unchanged lines record nothing.
- [ ] `backend/src/api/__tests__/call-lists.test.ts`: `PUT /:id/lines`, good and bad.

## Tests

Unit, live and route tests.

## Docs to update in the same commit

`docs/CALL-LISTS.md` ("The lines": the defaults' words), `docs/AUDIT.md`
(`list.lines_changed`).

## Not in this ticket

Saying them on a call (C10); editing them on screen (C12, C13).

## As built

*Empty until the ticket is done.*

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
