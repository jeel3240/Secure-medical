# Dashboard

The team's numbers for everyone signed in, agents included: the day so far, a
leaderboard, each lead's way from arriving to being sold, leads per day, the queue
right now and Seri's calls. Read-only. `GET /api/dashboard`
(`backend/src/api/dashboard.ts`, `backend/src/db/dashboard.ts`), on screen at
`/dashboard` (`frontend/src/pages/DashboardPage.tsx`), in the top menu between Queue
and Lists. On production since 2026-12-12.

## How it works

**Two switches** at the top:

- **Team / Me.** Team shows the whole team. Me narrows the five numbers and the
  funnel to the viewer's own work, picks out their row on the leaderboard ("You",
  in the accent blue) and says where they stand: "You're #2 of 8 today". The queue,
  leads per day and Seri's calls belong to everyone, so they stay the same, marked
  "Whole team". One request holds both views, so this switch asks nothing again.
- **Today / 7 days / 30 days** - Overview's periods (`ADMIN.md`, "Overview"):
  `today` starts at the viewer's midnight, read from the browser's `?tz=`; the
  others are the last 7 or 30 days. A switch keeps the old numbers on screen,
  faded, until the new ones land.

The page asks every **30 seconds** (`DASHBOARD_POLL_MS`), not the work screens'
five: it is looked at, not worked from, and ten browsers at five seconds would ask
as often as the queue for no gain.

**The cards**, top to bottom:

| Card | Team | Me |
|---|---|---|
| Five numbers | Leads in (with how many replied) · Calls made · Talked to · Sold (as a share of talked to) · Callbacks due today (with how many overdue) | Picked up · Calls made · Talked to · Sold · Your callbacks due today |
| Leaderboard | Every active agent, best first: Sold as a bar, "2 of 6 · 33%" sold of talked to, Calls | The same, the viewer's row picked out |
| From lead to sale | Of the leads that came in the period: replied, finished the questions, talked to an agent, sold - each a share of the first | Of the leads the viewer picked up in the period: called, talked to, sold |
| Leads per day | The last 7 days - 30 for the 30-day period - today last; leads in as a light column, the sold part at its foot in navy | Same |
| Queue right now | Per bucket: how many queued, HOT / WARM / LOW, how long the longest has waited, how many have no tier | Same |
| Seri's calls | Calls made · answered · voicemail · no answer; what happened when someone answered | Same |

**What each number counts:**

| Number | Counts |
|---|---|
| Leads in | Overview's: leads received in the period, by "Received" (`QUEUE.md`, "When a lead was received") - a lead its own call made among them, its arrival its "Received"; it never replies by text, so it adds to Leads in and not to replied (`PAY-PER-CALL.md`) |
| Calls made | Calls an agent placed from the browser in the period (`direction = 'outbound'`), answered or not |
| Talked to | **Different leads** a person spoke to on a call in the period: an answered call with a person on it - one they placed, one they took, or one they took over from Seri (`agent_id` set, `outcome = 'answered'`). A voicemail is not talking. A list customer is not a lead, so a rep's talk with one is not counted (`CALL-LISTS.md`, rule 2) |
| Sold | Overview's: leads closed as sold in the period - a Closed with the reason Sold, or the retired `sold` (`soldSql`). Leads, not presses. An agent's is what they saved |
| Callbacks due today | Open callbacks due by the end of the viewer's today, overdue ones included - Overview's Due today (`ADMIN.md`). The team's include Seri's not yet taken; Me's are the viewer's own. A lead's alone - a list customer's is on the Queue page's Missed calls card (`CALLBACKS.md`). Overdue: due before now |
| Picked up | Different leads the viewer picked up in the period (`lead.picked_up` in the activity log, `AUDIT.md`) - a transfer or call back they took included |
| Rate | Sold out of talked to. At the same number sold, the better rate ranks first |
| The funnel's steps | Each counts only the leads that came in (Team) or were picked up (Me) in the period, and only what happened to them since the period began - so each step is a share of the first, and the bars only narrow. Replied: an inbound text. Finished: `conversations.completed_at`. Talked to: as above. Sold: as above, by anyone (Team) or by the viewer (Me) |
| Leads per day | Leads received and leads sold on each day of the viewer's calendar. Days with nothing are listed, with zeros |
| Queue right now | The queue page's own set - its `BASE` and `INCLUDED` (`QUEUE.md`, "Who is in it") - counted by the bucket of each lead's newest conversation and by tier. Every bucket is listed, one with nobody in it with zeros. "Waiting longest" counts only leads nobody holds |
| Seri's calls | Leads' automated calls that ended in the period, by `script_result`, a call Twilio never placed (`not_placed`) left out. A call still going counts once it ends. A list customer's call is never hers and never counted (`lead_id IS NOT NULL`, C05) |

**The funnel is not the five numbers again.** Overview lost its funnel on 2026-09-28
because it drew the cards' own numbers as bars (`ADMIN.md`). This one follows one
group of leads - those that came in, or were picked up, in the period - so it says
something the numbers above it do not: where those leads stopped.

**Seri's rows** (`SERI_GROUP_OF`, `core/dashboard.ts`): Answered is every result but
`voicemail_left` and `unanswered`. Then: Sent to an agent (`transferred`), Transfer
missed (`transfer_missed`), Callback booked (`callback_booked` - one she booked, or
one booked because she failed; since F23 also one she booked on coming back after a
yes nobody took, which before was Transfer missed; since F26 her next-day calls are
among her calls too), Link sent (`link_sent`), Not interested
(`not_interested` and `opted_out`), Hung up (`hung_up` and `no_response`).

**The leaderboard's people:** every active agent, and a superadmin only once they
have placed a call, spoken to a lead or sold in the period - an account that only
runs the system would otherwise sit at the bottom with zeros. A deactivated agent
is not listed; their sales still count in the team's Sold.

**How fast:** about 95 ms against 50,000 leads, the queue part 77 of it - the same
set the queue page builds every five seconds for every agent (`npm run speed`,
`TESTING.md`, "The speed check").

## Rules

1. **Every signed-in person sees it**, agents included. A temporary password must be
   changed first, as on every screen.
2. **What agents see of each other is three counts**: sold, talked to and calls
   made. No lead's name, no note, no activity - Overview's activity feed and its
   "holding" and "last active" stay a superadmin's (`ADMIN.md`).
3. **"Me" is whoever asks.** The route takes no user id; nobody can ask for another
   person's view.
4. **Read-only.** No writer, so nothing to record in the activity log: looking is
   not an action (`AUDIT.md`).
5. **One meaning per number across screens.** Its periods, Leads in, Sold and Due
   today are Overview's own code (`sinceSql`, `soldSql`, `receivedSinceSql`), and the
   queue card is the queue page's set (`queueByBucket` beside `listQueue`), so two
   screens cannot disagree on a number both show.

## Data

Reads only: `leads` and `bucket_arrivals` (Received), `messages` (replied),
`conversations` (finished, the queue), `calls` (calls made, talked to, Seri's),
`dispositions` (sold), `callbacks`, `activity_log` (picked up), `users`, `buckets`,
`flows`, `tiers`. Writes nothing. The columns are `SCHEMA.md`'s.

## Code

| File | What it does |
|---|---|
| `backend/src/api/dashboard.ts` | `GET /api/dashboard`: signed in, password changed; `period` and `tz` parsed as on Overview (`parsePeriod`, `parseTimeZone`) |
| `backend/src/db/dashboard.ts` | `getDashboard(viewer, period, tz)`: the team's and the viewer's numbers, both funnels, the leaderboard's counts, the days, Seri's calls |
| `backend/src/db/queue.ts` | `queueByBucket`: the queue's set counted by bucket and tier |
| `backend/src/db/admin-overview.ts` | `sinceSql` and `soldSql`, shared with Overview |
| `backend/src/core/dashboard.ts` | `rankAgents` (best first), `SERI_GROUP_OF` and `seriSummary` (Seri's rows) |
| `frontend/src/api/dashboard.ts` | `getDashboard(period)`, the response's type |
| `frontend/src/pages/DashboardPage.tsx` | The page; `topStats`, `funnelSteps`, `rateText`, `chartLabel`, `seriRows` worked out before drawing |
| `frontend/src/styles/dashboard.css` | The charts - plain boxes, no chart library; the cards are the admin pages' |

## Tests

| What | Where |
|---|---|
| The leaderboard's order; Seri's rows - every call result placed, `not_placed` and an unknown one left out | `backend/src/core/dashboard.test.ts` |
| Signed out 401; agents and superadmins in; a temporary password 403; no writer; "Me" is the caller whatever the query says; period and zone passed on, a bad one 400 | `backend/src/api/__tests__/dashboard.test.ts` |
| Every number against a seeded world: Today, 7 and 30 days, two viewers, a deactivated agent's sale, a superadmin listed once they call, a time zone each side of the date line, Seri's results, the queue per bucket equal to the queue page's counts | `backend/scripts/dashboard-live-check.ts` |
| The five numbers, both funnels, rates, the days' labels, Seri's rows | `frontend/src/pages/DashboardPage.test.ts` |
| On screen: Team, Me without a second request, the viewer's row and rank, "Whole team", a bar per day, the period asking again | `frontend/src/pages/DashboardPage.render.test.tsx` |
| Its time at 50,000 leads | `backend/scripts/speed-check.ts` |

## Not done

- **Seri's calls count every lead's automated call** in the period. Since B54
  every one is hers; on production the robot's last calls, before Seri took them
  all, fall out of the 30-day window by early January. A list customer's call is
  left out (C05).
- **Calls made counts agents' browser calls only** - not calls rung in, nor Seri's
  transfers they took; those show in Talked to.
- **No team per bucket.** The leaderboard is one team. A team per bucket waits on
  the client (`BUCKETS.md`).
- **No targets or goals**, and no comparison with the period before - not asked for.

## Decisions

| Decision | By | Date |
|---|---|---|
| A dashboard for everyone, agents included, built to the approved mockup | Jeel (asked for by the client) | 2026-12-12 |
| Agents see each other's numbers - it helps everyone see who is doing well - with a Team / Me switch for their own | Jeel | 2026-12-12 |
| Next to each agent's sold, sold of talked to: more calls sell more, so "doing better" is fair only beside how many they spoke to | Jeel | 2026-12-12 |
| Its own page in the top menu, not on the queue page, which stays a work list | Jeel | 2026-12-12 |

## History

- 2026-12-27 · Seri's rows count her next-day calls · F26
- 2026-12-27 · Callback booked takes yeses nobody took that Seri came back to and booked - fewer Transfer missed · F23
- 2026-12-26 · Callbacks due: a lead's alone, never a list customer's · F08
- 2026-12-22 · Leads in counts a lead its own call made, which never replies by text · docs audit, Phase 10
- 2026-12-17 · In the top menu between Queue and Lists · audit
- 2026-12-15 · Seri's calls and the funnel are leads' calls only: a list customer's call is never counted · C05
- 2026-12-12 · On production · release
- 2026-12-12 · Built: the page, `GET /api/dashboard`, `queueByBucket`; Overview's
  `sinceSql` and `soldSql` shared; agents see each other's sold, talked to and calls
  made · Jeel
