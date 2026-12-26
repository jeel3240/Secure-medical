# F02 · Every text checks it

**Goal:** No text reaches a phone without a text permission. The check sits where
every text is sent, so the missed-call text, Seri's link text, the form's link and
an agent's text are all covered, and a refusal is recorded as a blocked number's
is.

**Why:** The client's decision, 2026-12-26 (`MISSED-CALLS.md`, Decisions): only SMS
leads are texted. Today a new caller is sent the missed-call text by design
(`PAY-PER-CALL.md`, rule 2).

**Depends on:** F01 · **Size:** M · **Status:** To do · **Deploy note:** from this
deploy a new caller whose call is missed gets no text.

## Build

- `backend/src/integrations/ezt-client.ts` `sendMessage`: beside the DNC check, the
  phones with no text permission (`MAY_TEXT_SQL`) refused with a new
  `NoTextPermissionError`.
- Each caller of `sendMessage` handles it as a blocked number:
  - `backend/src/db/outbound.ts` (`isBlocked`, `sendAndRecord`): the message row not
    kept, `sms.blocked` with `because: 'no_text_permission'`;
  - `backend/src/db/agent-sms.ts` `sendAgentSms`: the same;
  - `backend/src/db/list-texts.ts` `sendFormText`: refused, not `failed` - no try
    counted for it.
- `backend/src/db/lead-texts.ts` `sendMissedCallText` and `sendCallLinkText`: look
  first and send nothing - no message row - to a phone with no text permission;
  logged.
- The live checks that send to leads made without an arrival get grants:
  `backend/scripts/agent-sms-live-check.ts`, `retry-openers-live-check.ts`,
  `send-waiting-openers-live-check.ts`, `lead-texts-live-check.ts`.
- `backend/scripts/end-to-end.ts`: the new caller missed is no longer texted.

## Done when

- [ ] `integrations/ezt-client.test.ts`: a phone with no text grant refused before
      EZ Texting is asked; one with a grant sent.
- [ ] `backend/scripts/lead-texts-live-check.ts`: an SMS lead's missed-call text
      sent; a new caller's not, no message row.
- [ ] `backend/scripts/agent-sms-live-check.ts`: an agent's text to a new caller
      refused, `sms.blocked` recorded.
- [ ] `backend/scripts/list-calls-live-check.ts` (the 2): the form's link sent - the
      2 granted text (F01).
- [ ] `backend/scripts/calls-live-check.ts`: a new caller missed - no text; an SMS
      lead missed - texted.
- [ ] `npm run e2e`.

## Tests

The unit test at the one place every text passes; a live check per kind of text;
the e2e.

## Docs to update in the same commit

- `docs/PERMISSIONS.md`: the check and where it sits.
- `docs/PAY-PER-CALL.md`: rule 2 and "Someone we do not know" - no text; History
  keeps the old rule.
- `docs/INCOMING-CALLS.md` ("A missed call"), `docs/EZTEXTING-API.md`
  (`sendMessage`'s checks), `docs/CALL-LISTS.md` (the form's text), `docs/AUDIT.md`
  (`sms.blocked`'s `because`), `docs/LOGGING.md`, `docs/TESTING.md`.

## Not in this ticket

The SMS box on the lead's page (F03). Automated calls (F04). When the missed-call
text goes once Seri answers (F18-F20). The bucket's Texts switch and these texts
(`MISSED-CALLS.md`, "Not done").

## As built

*Empty until the ticket is done.*

---

Design: `docs/MISSED-CALLS.md`. Tracker: [`README.md`](README.md). One branch off `dev`,
merged `--no-ff`, code, tests and docs in one commit.
