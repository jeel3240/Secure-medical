# B57 · Configuration's switches as on/off toggles

**Goal:** Admin > Configuration's Texts, Calls and Seri switches look and work like
the header's "Taking calls" - an on/off toggle - still asking first.

**Why:** Jeel, 2026-12-06, on the cards' "Switch off" buttons during B45: "UI should
like toggle on off". Agreed the same day: the same toggle as "Taking calls"; the
confirm kept, as each switch starts or stops texts or calls to real people; the line
under each kept, as "On" alone can mislead - calls on with Seri off calls nobody.

**Depends on:** B32 · **Size:** S · **Status:** Done 2026-12-06 · **Deploy note:**
none - the page alone; the routes, the switches and what they do are unchanged.

## Build

- `frontend/src/components/Switch.tsx`: an on/off toggle on a light surface - the
  "Taking calls" track and thumb, green when on (`--color-call-live`), its word
  beside it; a `role="switch"` button named for its row, its state in
  `aria-checked`. It never flips itself: a click asks the caller. Disabled where it
  cannot go the way it would.
- `frontend/src/styles/controls.css`: `.switch`, `.switch__track`, `.switch__thumb`,
  `.switch__text` - tokens only, reduced motion respected.
- `frontend/src/pages/admin/ConfigPage.tsx`: `SwitchCard` shows the toggle in its
  row in place of the word and the Switch on / Switch off button; a click opens the
  same `ConfirmDialog`, whose button still says Switch on / Switch off. The toggle
  disabled, with the card's line saying why, where switching on could do nothing -
  texts with no group, calls with no pack, Seri with no key or pack.
- `layout/TakingCalls.tsx` unchanged: on the navy bar, its own colours.

## Done when

- [x] `Switch.test.tsx`: a switch named for its row, its state in `aria-checked`,
      "On" or "Off" beside it; a click asks and flips nothing; disabled, a click
      does nothing.
- [x] `ConfigSwitches.test.tsx`, `ConfigSeri.test.tsx`: every card switched through
      its toggle - off until the confirm, on once saved, unchanged by Cancel or by
      a refusal; disabled where it cannot be switched on.
- [x] Frontend `npm test` (561), lint, build; the type-system test over the new
      styles; seen in the browser by Jeel.

## Tests

The component's own test and the two pages' tests, which press the toggle as a
person would and read its state as a screen reader does.

## Docs to update in the same commit

`docs/ADMIN.md` (the switch cards, Seri's), `docs/FRONTEND.md` (History),
`docs/FRONTEND-STYLE.md` (`Switch.tsx`; the live green's use), this ticket and the
tracker.

## Not in this ticket

One switch in place of Calls and Seri - since B54 every call is Seri's, so both must
be on for a call and the two mean the same (Jeel, 2026-12-06): B58.

## As built

As above.

---

Design: `docs/ADMIN.md`, "Configuration". Tracker: [`README.md`](README.md). One
branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
