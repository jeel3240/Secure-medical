# C17 · Press 2: the form's text

**Goal:** a customer who presses 2 hears the form-sent line, is Form sent, and gets
one text holding their own link - the link's code stored on them with its expiry, a
month on, and the text recorded.

**Why:** the client's message and Jeel, 2026-12-14: press 2 for a text with a link to
the form; we build the form; the link works for one month; no more calls after 2
(`CALL-LISTS.md`, "The call", "The form"). Rule 1: the form's link is the only text a
list customer ever gets.

**Depends on:** C03, C15 · **Size:** M · **Status:** Done 2026-12-15 - proved under As built · **Deploy note:** a text
goes through the EZ Texting account production shares, so the probe below runs once
on a test phone before the ticket is merged.

## Build

- `backend/src/core/list-form.ts` (new): `newFormCode()` - 16 random bytes
  (`crypto.randomBytes`) as base64url, 22 characters; `isFormCode(s)` - that shape;
  `formLink(baseUrl, code)` - the base, `/f/`, the code;
  `FORM_LINK_LIFETIME` - one month.
- `backend/src/config.ts`: `FORM_PUBLIC_URL` (new, optional, the same shape as
  `PUBLIC_URL`) - the address the form's link opens; empty means `PUBLIC_URL`, as
  in production, where Caddy serves the page and the API at one address. Locally
  `PUBLIC_URL` is a tunnel to the API on port 3000, which serves no page, so a
  walk on a phone (C28) sets it to a tunnel to Vite on 5173. `checkLines` (C09)
  measures the link with this address.
- `backend/src/api/twilio-webhooks.ts`, `/auto/list-key`, `Digits` 2 - after the
  `takenByVerdict` check (C15), in one transaction under the customer's lock
  (`listCallResult`, C13): `key_pressed` and `pressed_at`, `script_result`
  `link_sent`, the customer's `form_code` (`newFormCode`) when not yet set,
  `form_expires_at` (`now() + interval '1 month'`) whenever a text is to go - the
  first press, or a press after a failed text - `result` `form_sent`, and
  `list_call.pressed`; then the form-sent line (`listEndTwiml`, C15) is answered at
  once, and the text sent after - Twilio is never kept waiting on EZ Texting.
- `backend/src/db/list-texts.ts` (new): `sendFormText(customerId)` - never throws;
  the order of `sendAndRecord` (`backend/src/db/outbound.ts`), on `list_texts`:
  - the row first, `sending`, with the form text filled (`fillLine`, C09; `{link}`
    from `formLink`); a second press finds a row that has not failed
    (`list_texts_one_live_per_customer`, C03) and sends nothing; after a failed
    one, a new row and a new send - the failed row kept;
  - `sendMessage` (`backend/src/integrations/ezt-client.ts`), which checks the DNC
    list itself;
  - sent: `sent` and EZ Texting's id, `list_customer.form_sent`;
  - a timeout (`isUnconfirmed`): left `sending` - it may have gone - and counted as
    sent;
  - a blocked number (`isBlocked`): `blocked`, and the customer stopped
    `stopped_dnc` (C10's `stopListCustomer`);
  - refused: `failed`, and the customer back to be called the next calling day, the
    try counted - whether the call settled before or after: `afterTry` (C10) reads
    the text's state for key 2.
- `backend/src/core/list-tries.ts` (C10's): `afterTry` takes the text's state - key
  2 is `form_sent`, unless the text failed: then no result, and the next calling
  day; a customer already stopped (`stopped_dnc` by a blocked text) keeps it,
  whichever settles first.
- `backend/src/lib/log.ts`: `formCode` in `FORBIDDEN`. Log `list_text.sent`,
  `list_text.failed` and `list_text.blocked` with `listCustomerId` and
  `eztMessageId` - never the body, which holds the link.
- `backend/src/core/activity.ts`: `list_customer.form_sent`.
- **The probe, once:** first `readContact` on one phone in `AUTO_CALL_TEST_NUMBERS`
  must find no contact - a test phone already in `weightloss` proves nothing - so a
  phone the account does not hold is used, or the probe waits for one; then the
  form text sent to it on the test account; the contact it leaves read back
  (`readContact`) - its groups and source - and written in `EZTEXTING-API.md`,
  "Findings". If the send puts the
  number in a group the poller reads, stop: the poller would take a list customer in
  as a lead.

## Done when

- [x] `backend/src/core/list-form.test.ts` (new): `newFormCode` - 22 characters,
      base64url, 1,000 of them all different; `isFormCode`; `formLink`.
- [x] `backend/src/api/__tests__/list-call-webhooks.test.ts`: 2 says the form-sent
      line and answers before the text is sent; 2 after a machine verdict does
      nothing.
- [x] `backend/scripts/list-calls-live-check.ts`: 2's writes and record in one
      transaction; the code and the expiry a month on, kept on a second press; after
      a failed text, the same code and a new expiry.
- [x] `backend/src/db/list-texts.test.ts` (new), with the EZ Texting client replaced:
      sent, timed out, blocked and refused, each row and each customer as above; a
      second press sends nothing; a press after a refused text sends a new one and
      keeps the failed row.
- [x] `backend/src/core/list-tries.test.ts`: key 2 with the text sent and failed;
      a blocked text's `stopped_dnc` kept, the call settled before and after.
- [x] The probe's finding in `EZTEXTING-API.md`.

## Tests

Unit, route, live and module tests, and the probe on the test account.

## Docs to update in the same commit

`docs/ENVIRONMENT.md` (`FORM_PUBLIC_URL`), `.env.example`,
`docs/EZTEXTING-API.md` ("Sending": a text to a number the account does not hold;
"Findings"), `docs/AUDIT.md` (`list_customer.form_sent`), `docs/LOGGING.md`
(the three events; `formCode` under "Redaction"), `docs/SCHEMA.md` (`list_texts`:
who writes it), `docs/CALL-LISTS.md`.

## Not in this ticket

The form itself (C18, C19).

## As built

2026-12-15. As the ticket, and:

- **`FORM_PUBLIC_URL` is read with the Twilio settings** (`twilio-settings.ts`,
  `formPublicUrl`, `formAddress`), not `config.ts`: a list call needs calling on, and
  `PUBLIC_URL` is read there. Malformed, calling is incomplete, as for the other
  optional ones. Passed to the api by `docker-compose.yml`; `formLinkBase`
  (`api/call-lists.ts`) checks the lines at the same address.
- **`sendFormText` takes the call** (`sendFormText(callId, { formBase, send })`), not
  the customer: the call names the customer and is the try a refusal must find. Its
  `send` is EZ Texting's `sendMessage` unless a check gives its own.
- **The press writes Form sent and the link only when a text is to go** - no text
  standing for the customer - in `listCallResult`'s transaction, the customer's row
  locked by the update; a result already there (a stop) kept.
- **A refusal is read whichever way round it lands.** The settle reads this call's
  text - the newest since the press (`afterTry`'s `textFailed`). After the settle,
  `failFormText` locks the call and customer as the settle does and redoes the try
  (`afterFailedText`): the same end as the other order. Recorded as
  `list_customer.form_failed` - a change of the customer's result the ticket did
  not name, so it has its record (`AUDIT.md`).
- **A timed-out text** is recorded `list_customer.form_sent` with `confirmed: false`;
  logged `list_text.unconfirmed`. Also logged: `list_text.not_sent`,
  `list_text.record_failed` (`LOGGING.md`).
- **A blocked text stops a customer whose 2 wrote Form sent**: `stopListCustomer`'s
  `formSent`.
- **`formCode` and `formLink` are redacted**; a plain `link` is not, as Seri's offers
  use the word.
- **The route tests are in `auto-call-webhooks.test.ts`**, as C14-C16's are.
- **`list-texts.test.ts`** replaces the database and EZ Texting and proves the order
  and the branches; every row and every customer is proved against Postgres by
  `list-calls-live-check`, with EZ Texting replaced.
- **Proved:** `list-form.test.ts` 6; `list-tries.test.ts` 6 more (a 2's text sent,
  refused before and after the settle, on the last try, blocked first, either order
  the same); 7 route tests (2's line and `link_sent`; the text after the answer, at
  `PUBLIC_URL` or `FORM_PUBLIC_URL`; nothing after the voicemail or for a key kept
  already; 2 during the wait; the database down); `list-texts.test.ts` 8; the
  settings 4; `list-calls-live-check` 78, 29 new; every live check; the e2e's 219.
- **The probe ran, 2026-12-15.** `scripts/dev-form-text-probe.ts`: `check` reads,
  sending nothing, whether the account holds each of `AUTO_CALL_TEST_NUMBERS`;
  `send <n>` texts one it does not hold, then reads what the send left against every
  bucket's groups. The laptop's one test phone was held - groups "Try" and
  "weightloss - In app" - so Jeel deleted its contact on the account; `check` then
  found it not held, and `send 1` texted it the form text. The contact it left: no
  group, source `OUTBOUND`, not opted out - in none of the groups the buckets read,
  and still in none read again minutes later. The poller cannot take a list customer
  in. Its old groups did not come back, so the answer is a new contact's
  (`EZTEXTING-API.md`, "Findings"). The local worker was stopped for the run, so its
  poller could not move the contact before it was read. The script reads the
  database through `DATABASE_URL`; from the laptop that is the host's port, not
  `postgres` - `DATABASE_URL=postgres://app:app@127.0.0.1:5433/leads`.

---

Design: `docs/CALL-LISTS.md`. Tracker: [`README.md`](README.md) - its rules and gates apply to every ticket. One branch off `dev`, merged `--no-ff`, code, tests and docs in one commit.
