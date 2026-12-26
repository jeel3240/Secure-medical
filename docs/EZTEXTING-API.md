# EZ Texting API

How EZ Texting's REST API behaves, as this app uses it: the endpoints, the contact
filters, the field mapping, groups and moving a contact, the rate limit, the inbound
webhook, and every finding behind them with its evidence and date. Use these exact endpoints and field names; a filter that
seems to work may be doing nothing ("Filters that are silently ignored"). The
client is `backend/src/integrations/ezt-client.ts`; what the poller and the webhook
do with the answers is `POLLER.md` and `WEBHOOKS.md`. EZ Texting's own reference,
with a "Try It" button for each call: https://developers.eztexting.com/reference -
and its quick start: https://developers.eztexting.com/docs/quick-start-guide.

## The account

| Rule | Why |
|---|---|
| The credentials in a local `.env` are a **test account**, which may be used for development, sending included. Its `weightloss` group is the test group: add contacts to it by hand in the dashboard - they arrive with source `WebInterface` - and send to it. Test settings: `EZT_SOURCE=WebInterface`, `EZT_SEND_GROUP=weightloss` (`ENVIRONMENT.md`); the group given to antibiotics by `npm run dev:bucket -- group antibiotics weightloss` (`RUNNING.md`, "Sending texts locally") | Jeel's decision, "Decisions" |
| Production's credentials are held by Jeel and set only on the server; developers get the test account's | `WORKFLOW.md`, "Before you start" |
| **Every contacts query is scoped to one group** - `listContacts` refuses without `groupName` | The account holds about 120,000 contacts |
| Partner leads in production arrive with source `API` | How the partner adds them |
| Two webhook subscriptions are permanent and are never removed: the client's Zapier one and production's | Others rely on them |
| A tunnel's subscription is registered when local testing starts and deleted when it stops | "Inbound webhook" |

## Endpoints

Base URL `https://a.eztexting.com/v1`. HTTP Basic Auth with the account's username
and password - no API key - from `EZT_USERNAME` and `EZT_PASSWORD`. The legacy API
(`app.eztexting.com`) is deprecated and returns dates without times; it is not used.

| Call | What | Used by |
|---|---|---|
| `GET /v1/contacts` | A page of contacts, filtered and sorted | The poller - `listContacts` |
| `POST /v1/messages` | Send a text: `{ "toNumbers": ["15551234567"], "message": "..." }` | Every send - `sendMessage` |
| `GET`, `POST /v1/webhooks/subscriptions`; `DELETE /v1/webhooks/subscriptions/{id}` | List, register and remove inbound-webhook subscriptions. API-only: there is no settings page | By hand - `RUNNING.md`, "Registering the subscription" |
| `GET /v1/contacts/{phoneNumber}` | One contact, read alone - its groups as they are now | The poller - `readContact`, each person it lists, before taking them in (B56); and the tests |
| `POST /v1/contacts` | Create a contact - or, for a number already there, update it; `groupIdsAdd` adds groups | Not by the app - the tests |
| `GET /v1/contact-groups` | A page of the account's groups | `listGroups` - the worker's look at the buckets' groups, every cycle, and `npm run bucket -- group` (B21) |
| `POST /v1/contact-groups` | Create a group: `{ "name": "...", "note": "..." }` | `createGroup` - a bucket's in-app group, by `ensureInAppGroup` (B21), which the poller calls before a bucket's first move (B24) |
| `POST /v1/contact-groups/{id}/contacts?phoneNumbers=...` | Add contacts to a group | `moveContact`, its first step - the poller, for each person it takes in (B24) |
| `DELETE /v1/contact-groups/{id}/contacts?phoneNumbers=...` | Remove contacts from a group | `moveContact`, its second step - the poller, once the add named the number (B24) |
| `DELETE /v1/contacts/{phoneNumber}`, `DELETE /v1/contact-groups/{id}` | Delete a contact, a group | Never by the app - the tests' clean-up of what they made |

## Listing contacts

The poller's query, for each bucket's main group, page after page until `last`
(B24):

```
GET /v1/contacts?filters[groupName][like]=weightloss&filters[source][eq]=API&sort=createdAt,desc&size=200&page=0
```

| Parameter | Behaviour |
|---|---|
| `size` | One of 10, 20, 50, 100, 200; anything else is a 400 |
| `sort=createdAt,desc` | Sorts on the server, newest first. **The default is oldest first**: omitting `sort`, or an unknown field such as `sort=bogusField,desc`, silently gives oldest-first with no error. `"sorted": true` in the response proves nothing: it appears even when the sort field is invalid. The date-based read depended on it; the two-group read reads the whole group, so the order no longer matters (B24) |
| `filters[groupName][like]` | Matches the **whole** group name: `weightloss` returns only the group named exactly `weightloss`, not `weightloss - sent`. Membership is re-checked after fetching regardless - by the group's id against `groups[]` (`groupWithId`, B24) |
| `filters[source][eq]` | One of `Unknown`, `WebInterface`, `Upload`, `WebWidget`, `API`, `Keyword` |
| `page` | From 0. The response is Spring Data paging: `content[]`, `totalElements`, `totalPages`, `last`, `pageable` |

There is **no date filter**, and a date could not show a returning contact anyway
("One contact per phone number"), so the poller reads each main group whole: whoever
is in it has not been taken in there yet (`POLLER.md`, "Why polling, and why by
group"). Until B24 it sorted newest first and stopped at its checkpoint.

**The list lags behind a move** by a minute or more - a contact just moved out of a
group is still listed in it, its `groups[]` as they were - while the contact read
alone shows the move at once. So the poller reads each person it lists alone before
taking them in (B56, "The list lags behind a move").

### Filters that work

Each was run against a value expected to exclude something, and `totalElements`
moved.

| Filter | Notes |
|---|---|
| `filters[groupName][like]` | |
| `filters[phoneNumber][like]` | |
| `filters[firstName][like]` | |
| `filters[lastName][like]` | |
| `filters[email][like]` | |
| `filters[note][like]` | |
| `filters[firstName][eq]` | Exact match |
| `filters[source][eq]` | The values above |
| `filters[optOut][eq]` | `true` or `false` |

`like` is a case-insensitive substring match: `jam`, `ami` and `JAMIE` all matched
"jamie" - hence the poller's group re-check.

### Filters that are silently ignored

`filters[groupId]` and `filters[id]` in any form; the operators `ne`, `in`, and
`like` on `source`; and every date or time filter. These return the full,
unfiltered set, exactly as a made-up field name does: **an unrecognised filter is
ignored, never rejected**, so a new filter is verified against a record it should
exclude. Validation is uneven: `filters[source][like]=ZZZ` is a 400 (`No enum
constant ...Contact.ContactSource.ZZZ`), because `source` is a validated enum, while
`filters[bogusField][gt]=xyz` is a 200 with every row.

### One contact

```json
{
  "phoneNumber": "15125550163",
  "firstName": "jamie",
  "lastName": "rivera",
  "email": "x@example.com",
  "note": "weightloss",
  "source": "API",
  "values": {},
  "createdAt": "2026-06-18T15:09:12Z",
  "optOut": false,
  "groups": [
    { "id": "46383471003", "name": "weightloss", "note": "...", "contactsCount": 1 },
    { "id": "46383554003", "name": "weightloss - sent", "note": "...", "contactsCount": 1773 }
  ]
}
```

A contact has no id of its own: the phone number is its identity. There is no
`updatedAt`, though the API reference lists one.

### Field mapping

| EZ Texting | Our column | Notes |
|---|---|---|
| `phoneNumber` | `leads.phone` | Arrives without the `+`; stored E.164, `"+" + phoneNumber` (`toE164`) |
| `firstName`, `lastName` | `first_name`, `last_name` | May be absent |
| `email` | `email` | Optional |
| `source` | `bucket_arrivals.source` | Only contacts of `EZT_SOURCE` are taken - `API` by default. Kept on each arrival; the lead's own copy went in 045 (B13) |
| `createdAt` | `bucket_arrivals.ezt_added_at` | ISO 8601 with seconds; kept on each arrival - a returning person's keeps their first. The date-based read's checkpoint until B24 |
| `optOut` | a `suppressed` conversation and a `dnc_list` row | True: never texted |
| `groups[].id`, `groups[].name` | - | Filtered by name and checked by id in code (`groupWithId`, B24). Not stored: the group a person was read in is their arrival's bucket's main group (`buckets.ezt_group_id`); the lead's own copy went in 045 (B13) |
| `values` | - | Custom fields, ignored |

No state, no consent reference and no partner lead id come through - nothing is
designed around them.

### The account's groups

| Group | Id | What |
|---|---|---|
| `weightloss` | 46383471003 | Where new leads land |
| `weightloss - sent` | 46383554003 | Where the client's own drip moves contacts after texting them |

A drip texting the leads' group would text them twice, so it is paused at go-live -
the client's job, not our code's; the poller tolerates a contact moving between the
two groups.

The account holds about forty groups in all (2026-12-02), the client's own among
them. The app reads only the groups its buckets hold, and creates each bucket's
second group, "<main group> - In app" ("Groups") - never touching the rest.

## Sending

`POST /v1/messages` with `toNumbers` without the `+`, as contacts come back
(`fromE164`). Before it, `sendMessage` refuses a number on the DNC list
(`BlockedNumberError`) and then one with no permission to be texted
(`NoTextPermissionError`, `PERMISSIONS.md`) - every text the app sends passes
there. The response carries the message's id, stored in
`messages.ezt_message_id`. Whether `+1…` is also accepted is not checked - the app
never sends it.

**A list customer's form text** (`CALL-LISTS.md`, "The form", C17) goes the same
way, to a number the account may never have held - an old customer is no lead.
Its id is kept on `list_texts`, not `messages` (`sendFormText`,
`db/list-texts.ts`). Such a send leaves a contact in **no group**, source `OUTBOUND`
- checked once by `scripts/dev-form-text-probe.ts` on 2026-12-15 (C17, "Findings").
The poller reads only its buckets' groups, and only contacts of `EZT_SOURCE`, so it
cannot take a list customer in as a lead. Run the probe again if EZ Texting changes
how it sends: `check` first, then `send <n>` to a test phone the account does not
hold.

The account's delivery type, Standard (130 characters) or Express (160), is not
confirmed with the client. The antibiotics opener is 130 characters plus the first
name - 134 for a four-letter name, up to 160 for a thirty-letter one; a longer name
is sent as "there" so it never goes over (`SEGMENT_LIMIT`, `core/messages.ts`). So
it is one segment on Express and two on Standard - worth settling before real
volume.

## Inbound webhook

A subscription posts every inbound text to our callback:

```json
{
  "id": "309112289003",
  "type": "inbound_text.received",
  "fromNumber": "16025550147",
  "toNumber": "15205550109",
  "message": "3",
  "received": "2026-09-14T17:06:31.042+00:00",
  "optIn": false,
  "optOut": false
}
```

| Field | Meaning |
|---|---|
| `fromNumber` | The lead's phone, without the `+` |
| `toNumber` | Our sending number |
| `message` | What they typed |
| `received` | Arrival time, with milliseconds |
| `optOut` | True: they opted out |
| `optIn` | True: they opted back in - the same as a START |
| `id` | **Not an id for the reply** - below |

### `id` is the outbound message being replied to

It is the id of *our* message the lead replied to. Sending a text, noting the id the
send returned (`309112289003`) and replying from the handset brought back a webhook
with that same value. So a lead who replies twice to one question - "3", then
"sorry, 2" - produces two webhooks with the same `id`: deduping on it would lose the
correction. The app dedupes on `(fromNumber, received)` instead, and keeps the `id`
in `messages.in_reply_to_ezt_id`, as it says which question was answered
(`WEBHOOKS.md`, "Why dedupe on (from_number, received_at)"; `SCHEMA.md`, `messages`).
EZ Texting retries webhooks, so the dedupe is load-bearing; the handler returns 200
fast.

### Subscriptions

| Behaviour | What it means for us |
|---|---|
| **A subscription covers the whole account** - no group, number or campaign filter: every inbound text to any of the account's numbers goes to every subscription | Replies to the client's own campaigns reach us; an unknown sender is never a new lead (`WEBHOOKS.md`, "Replies from numbers we hold no lead for") |
| Several of the same type coexist | Ours sits beside the client's Zapier one |
| **A subscription whose callback keeps failing is disabled**, and the account emailed with its id. A disabled one still lists normally in `GET /v1/webhooks/subscriptions`; the only way back is to create it again | The list alone does not show a webhook works |
| **A tunnel's subscription outlives the tunnel.** A quick cloudflared or ngrok address is random and released when the tunnel stops, so texts keep being posted - path token and all - to a hostname that is no longer ours until EZ Texting gives up; free hostnames are recycled, so someone else could be handed the client's inbound texts | Delete a tunnel's subscription when testing stops (`RUNNING.md`, "Receiving real replies locally") |
| **The `secret` given at registration never appears on delivery**, and no signature header comes | The sender cannot be verified; a random segment in the callback path stands in (`WEBHOOKS.md`, "The path token") |

## One contact per phone number

EZ Texting does not allow two contacts with the same number: a number already on
the account cannot be added as a second contact. A number delivered again
**updates the existing contact** - it adds the new group and keeps the old ones -
and **`createdAt` never moves**. Only the partner sees the 200 instead of a 201;
nothing on the contact says it came back. What does change is `groups[]`: a
contact the poller already took in for one group, seen in a group it was not in, is
the only sign of a return, and the poller sees it because it reads each main group
whole, by membership (`POLLER.md`, "Why polling, and why by group"; `BUCKETS.md`,
"Finding people: two groups per bucket").

The test, on the test account: a made-up number (+1 480 555 0142) created through
`POST /v1/contacts` in a new group A, then added to two more new groups 75 seconds
apart, and read back after each step with `GET /v1/contacts/{phoneNumber}` and the
poller's own list query on that group. Everything was deleted afterwards; nothing
was texted.

| Step | Response | `createdAt` (UTC) | Groups |
|---|---|---|---|
| `POST /v1/contacts`, `groupIdsAdd: [A]` - a new number | 201, `{"id": "<phone>"}` | 22:48:45 | A |
| `POST /v1/contacts` again, the same number, `groupIdsAdd: [B]` - the partner's way | **200**, `{"id": "<phone>"}` - updated, not refused | 22:48:45 | A, B |
| `POST /v1/contact-groups/{C}/contacts?phoneNumbers=<phone>` | 200, `["<phone>"]` | 22:48:45 | A, B, C |

The keys returned, by either read: `phoneNumber`, `firstName`, `lastName`, `source`,
`values`, `createdAt`, `optOut`, `groups`. `sort=updatedAt,desc` is accepted, which
proves nothing.

## Groups

The two-group read (`BUCKETS.md`, "Finding people: two groups per bucket") lists the
account's groups, creates a bucket's second group, "<main group> - In app" (Jeel,
2026-12-03), and moves each person taken in from the main group to it. The client -
`listGroups`, `createGroup`, `moveContact` - is B20's. `listGroups` is called by the
worker every cycle and by the bucket command, `createGroup` by `ensureInAppGroup`
(B21), and `moveContact` by the poller for each person it takes in (B24).

| Call | Behaviour |
|---|---|
| `GET /v1/contact-groups?page=0&size=200` | Paged as contacts are: `size` one of 10, 20, 50, 100, 200 - anything else a 400 - default 20; `content`, `last`, `totalElements`. Each group has `id`, `name`, `note`, `contactsCount` - **`contactsCount` is not a count to trust**: one of the account's groups shows -173. `listGroups` reads every page and keeps `id` and `name` |
| `POST /v1/contact-groups` | 201, `{ "id": "47658723003" }` - the id a string. **A name is 1 to 25 characters**: 26 is a 400, "size must be between 1 and 25" - so "Antibiotics - Added to app", 26, cannot be a group's name; the second group is "<main group> - In app" instead, and a main group 16 characters at most (`BUCKETS.md`, "Finding people"). **Names are unique**: a name already on the account is a 400, `Contact list with name "..." already exists`. `note` is kept with the group, read back by the list. `createGroup` refuses a name over `GROUP_NAME_MAX` before calling |
| `POST /v1/contact-groups/{id}/contacts?phoneNumbers=14805550144` | 200, the numbers added: `["14805550144"]`. The same for a contact already in the group. **For a number the account does not hold, it creates a contact** - source `API`, no name, `createdAt` that moment - and adds it |
| `DELETE /v1/contact-groups/{id}/contacts?phoneNumbers=14805550144` | 200, `["14805550144"]` - the same for a contact not in the group; `[]` for a number that is no contact |
| Either, with a group id that is not there | **400**, not 404: "Contact group not found" |
| Either, with the number as `+14805550144` | Accepted as without the `+`; the client sends it without, as for a send (`fromE164`) |

### Moving a contact

`moveContact(phone, fromGroupId, toGroupId)` adds the contact to the new group, then
removes it from the old one - through the group endpoints, never `POST
/v1/contacts`, which writes the whole contact. **The add comes first**, and the
remove only once EZ Texting names the number as added: a failure in between leaves
the person in both groups, where the next read finds them and moves them again -
never in neither. Both steps can be repeated safely, and a move is **two requests**
("Rate limit").

The test, on the test account, 2026-12-02 - `backend/scripts/dev-ezt-groups.ts`
(`npm run dev:ezt-groups`): a made-up contact, +1 480 555 0144, created the partner's
way in a new group, moved to another, and read back after each step; nothing texted,
everything deleted at the end, as the script always does.

| Step | Groups | Name, email, note, source, `createdAt`, opt-out |
|---|---|---|
| `POST /v1/contacts`, `groupIdsAdd: [from]` | from | As sent |
| `moveContact` - add, then remove | to | Unchanged |
| The poller's own query on each group, seconds after the contact was made | Listed in "to", not in "from" - which did not show the list's lag: "The list lags behind a move" | - |
| `moveContact` again, as a retry would | to - no error | Unchanged |
| `moveContact` to a group id that is not there | to - the add's 400, nothing removed | Unchanged |

### The list lags behind a move

**The contacts list - `GET /v1/contacts`, the poller's query - lags behind a move by
a minute or more; one contact read alone - `GET /v1/contacts/{phoneNumber}` - does
not.** For that time the list still lists the contact in the group it was moved out
of, with its `groups[]` there as they were before the move - the old group's id too,
so `groupWithId` cannot tell. Both steps of the move answer 200 with the number, so
nothing in them shows it either.

Found by B45, 2026-12-05: the switch-over moved the test phone out of `weightloss`
without a text, and the next cycle, 30 s later, listed it there again - its
conversation just expired, it was taken in as someone returning and texted.
Measured the same day on the test account, the worker stopped: a made-up contact,
+1 480 555 0144, made in a test group; the in-app group made the moment before the
move, as the switch-over makes its own; moved by `moveContact`; then the contact
read alone and the poller's own query on the old group, every 5 s. Then again with
ten made-up contacts, +1 480 555 0101 to 0110, moved at once.

| After | Read alone | The list |
|---|---|---|
| A contact made | In its group at once | Listed at once |
| The first move, the in-app group seconds old | Moved, at once | Listed in the old group, its groups the old one alone, to the end of the 60 s watched |
| A second move, the group a minute old | Moved, at once | Listed in the old group for 40 s; not from 45 s |
| Ten moved at once | All ten moved - at once, at 15 and at 30 s | All ten in the old group at 0, 15 and 30 s, where the watch stopped at its own floor of 120 requests left in the minute |

184 requests in all, never fewer than 113 of the minute's 200 left; nothing texted;
everything made deleted. B20's read-back ("Moving a contact") came seconds after its
contact was made, and did not show it. How long the lag can last is not known: the
longest seen, over a minute, was not watched to its end.

So the poller reads each person it lists alone before taking them in - one request
more for each - and leaves alone anyone that read shows out of the main group (`POLLER.md`, "A
cycle"; B56). The switch-over, which moved people from before without reading them,
passed over for ten minutes those it moved (`POLLER.md`, "The switch-over - a
record").

## Rate limit

**200 requests a minute for the whole account**, in a fixed window that refills at
once (EZ Texting's guide: https://developers.eztexting.com/docs/rate-limits). Every
reply carries `X-Rate-Limit-Remaining` - seen falling by one a request on the test
account, so a move costs two. Over the limit, by EZ Texting's guide, a 429 with no
body, `X-Rate-Limit-Retry-After-Milliseconds` and `Retry-After` in seconds; the
client throws `EztRateLimitError` with that wait, for every call - a read, a send, a
group call - so a caller can stop for the cycle and go on next time. Every other
failure is thrown as it came, so a send that timed out is still told from a refused
one (`db/outbound.ts`, `isUnconfirmed`).

**A 429 has not been seen**, on purpose: the limit is the whole account's, and the
account also holds a group named Antibiotics and production's webhook subscription
("Subscriptions") - so a test never spends the minute's requests to see one, and
runs no loop against the account. B20's script makes about twenty-five; B21's run
on the account, twelve (2026-12-03).

What it means for the poller: each cycle reads every bucket's main group whole, one
request per 200 contacts - a few a cycle once each group holds only people not yet
taken in; each person taken in costs one more read alone (B56) and two more for the move, each text one - and the look at the
buckets' groups, one a cycle while a bucket holds a group (B21): two a minute at the
30-second interval. At 50 to 100 leads a day
that is a few requests a cycle, far inside the limit; a backlog - a bucket switched
on with hundreds waiting - is where the poller stops on a 429 and goes on next cycle
(B24, `POLLER.md`, "Why each piece is there"). The switch-over moved 25 a cycle -
50 requests every 30 seconds, about 100 a minute with a page read: half the
account's, so production's texts and reads went on beside it (B25, `POLLER.md`, "The
switch-over - a record").

## STOP handling

A lead texting STOP to the account's number gets EZ Texting's own reply at once,
before our webhook is involved:

> PillRx: You have opted out of this program & will no longer receive any
> messages. Reply REPORT to report unwanted messaging. Text START to opt back in.

EZ Texting also sets the contact's `optOut` to `true`, which the poller reads.
Texting START sets it back to `false`, and the inbound payload carries `optIn` as
well as `optOut`, which is how an opt-in arrives beside the keyword. "PillRx" is the
brand configured on the account and appears in its compliance replies; our texts
sign as "eDrugstore", and which name is right is the client's call. What our app
does on a STOP and a START - nothing sent, the number blocked, the block lifted - is
`STATE-MACHINE.md`, "What STOP does, end to end" and "Opting back in".

EZ Texting answers HELP and INFO itself too, with the account's help text: INFO
never reaches us as a reply to our question, which is why the antibiotics flow says
"Learn more" rather than "reply INFO" ("Findings").

## Findings

| Finding | Evidence | Date |
|---|---|---|
| The endpoints and field names above hold | Tested against the account | 2026-09-10 |
| `size` must be one of 10, 20, 50, 100, 200 | Any other value is a 400 | 2026-09-10 |
| `filters[groupName][like]` matches the whole group name | `like=weightloss` returned the 3 contacts of `weightloss`; `like=weightloss - sent` returned that group's 1,773 | 2026-09-10 |
| `sort=createdAt,desc` sorts on the server | Against the 1,773-contact group, `desc` and `asc` returned entirely different first pages - newest 2026-07-20, oldest 2024-07-19 | 2026-09-11 |
| The default order is oldest first, and an unknown sort field is silently ignored | Omitting `sort`, and `sort=bogusField,desc`, both gave oldest-first with no error | 2026-09-11 |
| The working filters, and `like`'s case-insensitive substring match | Each run against a value expected to exclude something; `jam`, `ami` and `JAMIE` all matched "jamie" | 2026-09-11 |
| No date filter exists | Against a group of 3 contacts, one three months older than the cutoff, seventeen variants all returned the full set: field names `createdAt`, `created`, `dateCreated`, `created_at`; operators `gt`, `gte`, `ge`, `$gt`, `after`, `greaterThan`, `min`, `from`, `start`, `between`, `eq`; values as ISO, date-only, no-Z and epoch millis; top-level `since`, `startDate`, `fromDate`, `createdAfter`, `createdAtFrom`, `updatedAfter`. Controls: `filters[firstName][like]=jamie` returned 1 and `filters[optOut][eq]=true` returned 1, while `filters[bogusField][gt]=xyz` returned all 3 - identical to every date attempt | 2026-09-11 |
| The inbound webhook's payload is as above | Against the account; then a real text arriving through an ngrok tunnel on 2026-09-15 | 2026-09-14 |
| `id` is the id of our message being replied to | A text sent, its id noted (`309112289003`), a reply from the handset: the webhook carried the same value | 2026-09-14 |
| The registration `secret` never appears on delivery | No signature header on any delivery | 2026-09-14 |
| A subscription covers the whole account | Replies to the client's own marketing campaigns arrived at our callback | 2026-09-16 |
| One contact per phone number | Checked by Jeel | 2026-09-19 |
| STOP gets EZ Texting's own reply and sets `optOut` | STOP texted to the account's number from a test handset | 2026-09-19 |
| START sets `optOut` back to `false` | START texted from a test handset | 2026-09-22 |
| A failing subscription is disabled, and the account emailed | An email about a subscription pointing at a dead ngrok tunnel | 2026-09-22 |
| The account holds two subscriptions: the client's Zapier one and production's | The list; the webhook.site one seen on 2026-09-14 was gone, and who removed it is not recorded | 2026-09-22 |
| EZ Texting answers STOP, HELP and INFO itself; INFO never reaches us as a reply to our question - the lead gets the account's help text | INFO texted to the account from a test handset - so the antibiotics flow says "Learn more", not "reply INFO" (`FLOWS.md`, Decisions) | 2026-10-05 |
| "Learn more" passes through to our webhook, and EZ Texting sends nothing of its own for it | Texted from a test handset in the real-phone walk of the antibiotics flow | 2026-10-06 |
| A text over 160 characters arrives as one message on the handset | The 243-character reply to No on `q2` joined with `q3`, in the same walk | 2026-10-06 |
| Two texts sent 1.2 seconds apart reached our webhook 33 milliseconds apart - EZ Texting delivered them together | The same walk; why a reply before our text is not an answer (`STATE-MACHINE.md`, rule 2c) | 2026-10-06 |
| A number delivered again updates the contact; `createdAt` never moves; there is no `updatedAt`; only `groups[]` changes | "One contact per phone number" - the three-step test | 2026-11-27 |
| Groups list paged as contacts are; `contactsCount` can be below zero | `GET /v1/contact-groups` at sizes 10, 20 and 200: 41 groups; size 7 a 400; one group's count -173 | 2026-12-02 |
| A group name is 1 to 25 characters; names are unique | 25 characters created; 26, 40 and "Antibiotics - Added to app" each a 400, "size must be between 1 and 25"; a name already there a 400, "already exists" | 2026-12-02 |
| A contact moves between groups by the group endpoints, the remove `DELETE /v1/contact-groups/{id}/contacts`; nothing else on it changes | "Moving a contact" - `dev-ezt-groups.ts`, 20 checks | 2026-12-02 |
| Adding to a group a number the account does not hold creates a contact; removing one returns `[]`; a group id not there is a 400 | The probe before the script, a second made-up number, deleted | 2026-12-02 |
| `X-Rate-Limit-Remaining` on every reply, falling by one a request from 200 | Every call of the day's tests | 2026-12-02 |
| A group's note of 84 characters is kept - the note `ensureInAppGroup` gives the in-app group it creates | B21's run: "zzb21-... - In app" created through `ensureInAppGroup`, its note read back from the list as given, then deleted | 2026-12-03 |
| A group deleted on the account is gone from `GET /v1/contact-groups` at once - what the worker's look marks missing | B21's run: the next `listGroups` after the delete did not list it | 2026-12-03 |
| The contacts list lags behind a move by a minute or more - the contact listed in the group it left, with its old `groups[]`; the contact read alone does not lag | "The list lags behind a move" - B45's text to the test phone, then eleven made-up contacts moved and watched, 184 requests | 2026-12-05 |
| A text to a number the account does not hold creates a contact in **no group**, source `OUTBOUND` - a value not among the source filter's six - `optOut` false; still in no group read again minutes later | C17's probe: Jeel deleted the laptop's test phone from the account, then `dev-form-text-probe.ts` sent it the form text and read the contact back after 5 seconds and again later | 2026-12-15 |
| A contact deleted on the account and texted again comes back as a new contact: its old groups are not restored | The same probe - the phone had been in two groups before the delete, and came back in none | 2026-12-15 |

## Decisions

| Decision | By | Date |
|---|---|---|
| The account behind the development credentials is a test account: it may be used for development, sending included, with `weightloss` as the test group | Jeel | 2026-09-14 |

## How to add an entry

1. Check the behaviour against the test account - with a control that proves the
   call did something, since EZ Texting ignores what it does not know.
2. Write it here in the same commit as any code that relies on it: a row in
   "Findings" with its evidence and date, and the endpoint, filter or field in its
   table. Then a History line.

## History

- 2026-12-26 · `sendMessage` refuses a number with no permission to be texted · F02
- 2026-12-17 · No `EZT_GROUP`: the test group given by the bucket command; a return seen by reading the group whole; the switch-over in the past tense · audit
- 2026-12-15 · A text to a number the account does not hold: a contact in no group, source `OUTBOUND`; a deleted contact texted again comes back new - "Sending", "Findings" · C17's probe
- 2026-12-15 · "Sending": a list customer's form text, to a number the account may not hold · C17
- 2026-12-12 · The field mapping: `source` and `createdAt` kept on each arrival only, the groups not stored - the lead's copies gone in 045 · B13
- 2026-12-05 · The list lags behind a move, the contact read alone does not - found by B45, measured on the test account; `GET /v1/contacts/{phoneNumber}` now the poller's (`readContact`), a read alone before each person is taken in; B20's read-back corrected · B45, B56
- 2026-12-03 · The switch-over's pace against the rate limit: 25 moves a cycle, about half the account's minute · B25
- 2026-12-03 · The poller's calls: every bucket's main group read whole, 200 a page; `moveContact` for each person taken in; a 429 stops the poll · B24
- 2026-12-03 · `listGroups` called every cycle by the worker's look at the buckets' groups and by the bucket command, `createGroup` by `ensureInAppGroup`; the second group's name "<main group> - In app"; B21's run on the account, twelve requests · B21
- 2026-12-02 · Groups and moving a contact, tested and built into the client: `listGroups`, `createGroup`, `moveContact` (add, then remove) - names 1 to 25 characters and unique, the remove endpoint, a number the account lacks created by an add; the rate limit, 200 a minute for the account, and `EztRateLimitError` for a 429 on every call; `dev-ezt-groups.ts`, the test · B20
- 2026-11-27 · Rewritten as a reference: endpoints, filters, field map, webhook fields, and findings with evidence and date; the account's rules kept here, as the one owner; the poller sketch (every 45 s, an enqueued opener job) handed to `POLLER.md`, which has the real cycle; STOP's effects and the dedupe left to `STATE-MACHINE.md` and `WEBHOOKS.md`; the "unchecked" `createdAt` question closed by the day's test · D12
- 2026-11-27 · Four findings from the real-phone walks of the antibiotics flow (2026-10-05, 2026-10-06), until then told only in `FLOWS.md` and `STATE-MACHINE.md`: HELP and INFO answered by EZ Texting, "Learn more" passed through, a long text arriving as one, two texts delivered together; the subscription and tunnel links pointed at `RUNNING.md` · D14, D23
- 2026-11-27 · The test of a number delivered again: updated, `createdAt` unmoved, no `updatedAt` · `BUCKETS.md`
- 2026-10-05 · Our texts sign as "eDrugstore" - they signed "Secure Medical" until then; the opener is the antibiotics one, 130 characters plus the name (the first opener was 147) · Phase 5, flows
- 2026-09-22 · Two subscriptions on the account; the webhook.site one gone
- 2026-09-19 · One contact per phone number confirmed; whether a re-delivery resets `createdAt` left unchecked until 2026-11-27
- 2026-09-14 · The account is a test account (Jeel). Until then it was treated as the client's live account: never query without the group filter, never send to any group but a `dev-test` group of our own phones, and developers to use their own EZ Texting trial account, never these credentials. The source filter made configurable, `EZT_SOURCE`, default `API` - contacts added by hand are `WebInterface`
- 2026-09-10 · Written: tested against the account that day, with a sketch of the poller - every 45 seconds, a `send_opener` job enqueued for each new lead, the group and source written in. The real poller differs: every 30 seconds from `settings`, the opener sent in the same cycle with no job queue, the group and source from `EZT_GROUP` and `EZT_SOURCE`, a phone already on `dnc_list` saved suppressed too, the conversation started on the active flow's first question (`POLLER.md`)
