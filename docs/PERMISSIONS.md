# Who may be texted or called

Every phone the app holds has a list of permissions - `call`, `text` - each with
where it came from and when. Only a lead from EZ Texting may be texted - and a list
customer who pressed 2 for the form's text, from then; anyone the
app may call by itself has a call permission; the DNC list says no to both. The
rule is `backend/src/core/permissions.ts`; the table and its SQL
`backend/src/db/permissions.ts`.

## How it works

### Where each permission comes from

A permission is written once, by the event that gives it, in that event's own
transaction - never by hand, never changed afterwards. One exception, the deploy
that brought the list: "Caught up", below.

| Event | Call | Text | Written by |
|---|---|---|---|
| A lead taken in from EZ Texting - any arrival but one a call made | yes | yes | `recordArrival` (`backend/src/db/arrivals.ts`), from `takeIn` |
| Someone we do not know calling us - an arrival with `source = 'called_in'` (`PAY-PER-CALL.md`) | yes | no | `recordArrival`, from `startIncomingCall` |
| A customer with a phone on an uploaded list | yes | no | `createList` (`backend/src/db/call-lists.ts`) |
| A list customer pressing 2 for the form's text (`CALL-LISTS.md`) | - | yes, from then | `listCallResult` (`backend/src/db/auto-calls.ts`), before the text is sent |

A number on the DNC list - a STOP, an opt-out on a call, a rep's Remove - may be
neither texted nor called, whatever it was granted (`AGENT-WORKSPACE.md`,
"Blocking a number"). A release from the DNC list gives back what the grants
allowed.

What each source gives is `SOURCE_GRANTS`; which source an arrival is,
`arrivalGrants` - one whose source is our own `called_in` is someone who called us,
any other came from EZ Texting.

### Reading it

`mayText` and `mayCall` decide from a phone's grants and whether it is on the DNC
list. `mayTextSql(phone)` and `mayCallSql(phone)` are the same rule in SQL, for a
query that holds the phone; the live check proves they agree for every case.
`permissionsOf(phone)` lists a phone's grants.

### Every text is checked

`sendMessage` (`backend/src/integrations/ezt-client.ts`), which every text the app
sends goes through, refuses a number on the DNC list (`BlockedNumberError`) and
then one with no permission to be texted (`NoTextPermissionError`) - so no caller
can forget it. Each caller treats the second as a blocked number:

- **An automated text** - the first question, a reply in the flow, the missed-call
  text, Seri's link - keeps no message row and records `sms.blocked`, by nobody,
  `because: 'no_text_permission'` (`sendAndRecord`, `backend/src/db/outbound.ts`); it
  is not tried again.
- **The missed-call text and Seri's link** look first (`sendMissedCallText`,
  `sendCallLinkText`, `backend/src/db/lead-texts.ts`): to a lead with no text
  permission nothing is tried, no row kept - `sms.no_permission` in the log.
- **An agent's text** (`sendAgentSms`) is refused before EZ Texting is asked - 409
  `no_text_permission` - with `sms.blocked` by the agent, saying why. The lead's
  page shows no box for such a lead (`flags.mayText`; `AGENT-WORKSPACE.md`, "Blocking
  a number").
- **The form's text** has its permission from the 2; refused for want of one, it
  would be kept as any refused text (`sendFormText`).

So a pay-per-call caller and a list customer are never texted, but for the form's
link the customer asked for.

### Every automated call is checked

The dialler picks only a phone with a permission to be called - a lead
(`leadsToCall`, `mayCallSql`) and a list customer (`listCustomersToCall`,
`LIST_DUE_PARTS.permitted`) - and each call's lock asks again
(`startAutomatedCall`, `startListCall`): a phone with none is refused as
`no_permission`, after `blocked`, recorded as `call.refused`; a list customer is
not stopped for it. Every lead from EZ Texting and every uploaded customer with a
phone has one, so neither is met today; the check makes it a rule. An agent's own
call is not checked: a person decides, and the DNC list still stops it
(`TWILIO.md`).

### What was there before

Migration 057 gave everything already held its permissions, each dated by its
event: every arrival (028 gave every lead one), every list customer with a phone,
every 2 pressed.

### Caught up

A deploy migrates while the old code still runs (`DEPLOY.md`, "Deploying"). So
whatever the code from before F01 took in between 057 and the new code starting - a
lead from the poll, a caller made a lead, an upload, a 2 - has no grant, and its
event will never write one: from then on, that lead would never be texted or called
by the app. The worker writes them itself, at the top of every cycle
(`grantMissing`, F30): each source's grants an event should have and does not, by the
same rules, each dated by its event and naming it - with one `permission.caught_up`
activity row per event, in the same statement. After Phase 11's deploy it writes
nothing; if it ever does again, a writer forgot its grant - the worker's log says so
(`permission.caught_up`, `LOGGING.md`).

## Rules

1. **A permission is only added**, by the event that gives it, in that event's
   transaction - or, for an event older code took in, late, by the worker, dated by
   the event ("Caught up"). The table refuses every change and delete.
2. **Each permission names its event** - the arrival, the list customer, or the
   call a 2 was pressed on - and a source gives only its own kinds.
3. **The DNC list overrides every permission.**
4. **No activity row of its own:** a grant is part of an action already recorded in
   its transaction - the arrival, the upload (`list.uploaded`), the 2
   (`list_call.pressed`) (`AUDIT.md`). A grant caught up late has its own,
   `permission.caught_up`, since no action of that moment recorded it.

## Data

`contact_permissions` (057): phone, kind, source, the event it names, when -
`SCHEMA.md`. It reads `dnc_list`.

## Code

| File | What it does |
|---|---|
| `backend/src/core/permissions.ts` | `SOURCE_GRANTS`, `arrivalGrants`, `mayText`, `mayCall` |
| `backend/src/db/permissions.ts` | `grantPermission`, `permissionsOf`, `mayTextSql`, `mayCallSql`; `grantMissing`, the grants an event did not write (F30) |
| `backend/src/worker/index.ts` | Runs `grantMissing` first in every cycle |
| `backend/src/db/arrivals.ts` | `recordArrival` writes an arrival's grants with it |
| `backend/src/db/call-lists.ts` | `createList` grants each customer with a phone a call |
| `backend/src/db/auto-calls.ts` | `listCallResult` grants a 2 a text |
| `backend/src/integrations/ezt-client.ts` | `sendMessage` refuses a number with no text permission - `NoTextPermissionError` |
| `backend/src/db/outbound.ts`, `backend/src/db/lead-texts.ts`, `backend/src/db/agent-sms.ts`, `backend/src/db/list-texts.ts` | Each sender's handling of it |
| `backend/src/db/lead-detail.ts`, `frontend/src/pages/workspace/SmsCompose.tsx` | `flags.mayText`, and the SMS box shut without it |
| `backend/src/db/auto-dial.ts`, `backend/src/db/list-dial.ts`, `backend/src/db/auto-calls.ts`, `backend/src/db/list-calls.ts` | The dialler picks, and each call's lock refuses, by the call permission |

## Tests

| What | Where |
|---|---|
| What each source gives; the rule, the DNC list overriding it | `backend/src/core/permissions.test.ts` |
| Each event writes its grants; what the table refuses; the SQL agreeing with the rule; the grants older code left out, caught up once, dated and recorded | `backend/scripts/permissions-live-check.ts` |
| 057's fill over 056's database, every other row as it was | `backend/scripts/permissions-upgrade-check.ts` |
| A lead from EZ Texting, a list and a 2, a stranger calling - each its grants; the stranger never texted | `npm run e2e` |
| `sendMessage` refuses a number with no text grant, after the DNC check | `backend/src/integrations/ezt-client.test.ts` |
| The missed-call text to an SMS lead, never to one who called us; an agent's text to them refused and recorded | `backend/scripts/lead-texts-live-check.ts`, `backend/scripts/agent-sms-live-check.ts` |
| A lead and a list customer with no call permission never picked, refused `no_permission` if asked | `backend/scripts/auto-dial-live-check.ts`, `backend/scripts/auto-calls-live-check.ts`, `backend/scripts/list-dial-live-check.ts`, `backend/scripts/list-calls-live-check.ts` |
| `flags.mayText`; the route's 409; the box shut, saying why | `backend/scripts/lead-detail-live-check.ts`, `backend/src/api/__tests__/agent-sms.test.ts`, `frontend/src/pages/workspace/SmsCompose.test.tsx` |

## Not done

- **A grant from an agent's word** - "they said we may text them": not asked for.
- **Withdrawing one permission alone** - text but not call: the DNC list takes
  both away, as it always has.

## Decisions

| Decision | By | Date |
|---|---|---|
| A list of permissions - call or text, where each came from, when - checked before every text and automated call: EZ Texting lead call and text; uploaded list call; a 2 text; called us call; the DNC list neither | Jeel | 2026-12-26 |
| Only leads from EZ Texting are texted; pay-per-call callers and list customers never get the missed-call text - the client's decision; a list customer's 2 still sends the form's link, which they asked for | Jeel | 2026-12-26 |

## History

- 2026-12-29 · The opening names the one text a list customer may get: the form's, after a 2 · docs read against the code
- 2026-12-27 · Caught up: the worker writes the grants an event from older code did not - the minute of a deploy between 057 and the new code · F30
- 2026-12-26 · Every automated call checked: the dialler picks, and each lock refuses, by the call permission · F04
- 2026-12-26 · The SMS box shut, and an agent's text refused before EZ Texting, for a lead with no text permission · F03
- 2026-12-26 · Every text checked: `sendMessage` refuses a number with no text permission · F02
- 2026-12-26 · Written: the permissions list, its writers and migration 057 · Jeel: "store which we have permission call or text" · F01
