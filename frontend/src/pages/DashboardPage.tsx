import { useCallback, useState } from 'react';
import { getDashboard, type Dashboard, type DashboardPeriod } from '../api/dashboard';
import { usePolling } from '../api/usePolling';
import { useAuth } from '../auth/store';
import { Banner } from '../components/Banner';
import { LiveStatus } from '../components/LiveStatus';
import { Segmented } from '../components/Segmented';
import { Spinner } from '../components/Spinner';
import { formatAge } from '../lib/format';

/**
 * The dashboard: how the team is doing, for everyone - DASHBOARD.md.
 *
 * The client asked for a screen every agent can see; Jeel approved its mockup on
 * 2026-12-12. Agents see each other's sold, talked to and calls made - it
 * helps everyone see who is doing well - and **Team / Me** narrows the top
 * numbers and the funnel to the viewer's own work, with their row picked out on
 * the leaderboard. The queue, the leads per day and Seri's calls belong to
 * everyone, so they stay the same, marked "Whole team".
 *
 * Read-only. One request holds both views, so Team / Me switches without a
 * round trip; the period asks again, keeping the old numbers on screen, faded,
 * until the new ones land - as on Overview.
 */

/** A dashboard is looked at, not worked from: every 30 seconds, not the work screens' five. */
export const DASHBOARD_POLL_MS = 30_000;

export type DashboardView = 'team' | 'me';

const VIEWS: { value: DashboardView; label: string }[] = [
  { value: 'team', label: 'Team' },
  { value: 'me', label: 'Me' },
];

const PERIODS: { value: DashboardPeriod; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

const PERIOD_LABEL: Record<DashboardPeriod, string> = { today: 'Today', '7d': 'Last 7 days', '30d': 'Last 30 days' };
const PERIOD_WHEN: Record<DashboardPeriod, string> = { today: 'today', '7d': 'in the last 7 days', '30d': 'in the last 30 days' };

/** "33%" - 0% when there is nothing to divide by. */
export function percent(part: number, whole: number): string {
  return `${whole > 0 ? Math.round((part / whole) * 100) : 0}%`;
}

/** "2 of 6 · 33%" - sold out of talked to; "-" when they spoke to nobody. */
export function rateText(sold: number, talkedTo: number): string {
  return talkedTo > 0 ? `${sold} of ${talkedTo} · ${percent(sold, talkedTo)}` : '-';
}

/** The five numbers across the top, for the whole team or for the viewer. */
export function topStats(d: Dashboard, view: DashboardView): { label: string; value: number; sub: string }[] {
  if (view === 'me') {
    return [
      { label: 'Picked up', value: d.me.pickedUp, sub: 'Leads you took' },
      { label: 'Calls made', value: d.me.callsMade, sub: 'Your calls' },
      { label: 'Talked to', value: d.me.talkedTo, sub: 'Leads you spoke to' },
      { label: 'Sold', value: d.me.sold, sub: `${percent(d.me.sold, d.me.talkedTo)} of talked to` },
      { label: 'Your callbacks due today', value: d.me.callbacksDue, sub: `${d.me.callbacksOverdue} overdue` },
    ];
  }
  return [
    { label: 'Leads in', value: d.team.leadsIn, sub: `${d.funnel.replied} replied` },
    { label: 'Calls made', value: d.team.callsMade, sub: 'By agents' },
    { label: 'Talked to', value: d.team.talkedTo, sub: 'Leads spoken to' },
    { label: 'Sold', value: d.team.sold, sub: `${percent(d.team.sold, d.team.talkedTo)} of talked to` },
    { label: 'Callbacks due today', value: d.team.callbacksDue, sub: `${d.team.callbacksOverdue} overdue` },
  ];
}

/** From lead to sale: each step a share of the first, the last one the sale. */
export function funnelSteps(d: Dashboard, view: DashboardView): { label: string; value: number; share: string | null; width: string }[] {
  const steps: [string, number][] =
    view === 'me'
      ? [
          ['Picked up', d.myFunnel.pickedUp],
          ['Called', d.myFunnel.called],
          ['Talked to', d.myFunnel.talkedTo],
          ['Sold', d.myFunnel.sold],
        ]
      : [
          ['Leads in', d.funnel.leadsIn],
          ['Replied', d.funnel.replied],
          ['Finished questions', d.funnel.finished],
          ['Talked to an agent', d.funnel.talkedTo],
          ['Sold', d.funnel.sold],
        ];
  const first = steps[0][1];
  return steps.map(([label, value], i) => ({
    label,
    value,
    share: i === 0 ? null : percent(value, first),
    // A sliver for a step with something in it, so it never reads as empty; at most the whole width.
    width: first > 0 ? `${value > 0 ? Math.min(100, Math.max(2, (value / first) * 100)) : 0}%` : '0%',
  }));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Dec 6" from `2026-12-06`, read as a calendar day - never through `Date`, which would shift it by the zone. */
export function shortDay(day: string): string {
  const [, month, date] = day.split('-').map(Number);
  return `${MONTHS[month - 1]} ${date}`;
}

/** The chart's labels: every day for a week; for 30 days every fifth, counted back from today, so today is always named. */
export function chartLabel(index: number, count: number, day: string): string {
  const back = count - 1 - index;
  if (back === 0) return 'Today';
  return count <= 7 || back % 5 === 0 ? shortDay(day) : '';
}

/** What happened when someone answered Seri, in the order the card lists it. */
export function seriRows(seri: Dashboard['seri']): { label: string; value: number; tone: string }[] {
  return [
    { label: 'Sent to an agent', value: seri.outcomes.transferred, tone: 'good' },
    { label: 'Transfer missed', value: seri.outcomes.transferMissed, tone: 'warn' },
    { label: 'Callback booked', value: seri.outcomes.callbackBooked, tone: 'navy' },
    { label: 'Link sent', value: seri.outcomes.linkSent, tone: 'accent' },
    { label: 'Not interested', value: seri.outcomes.notInterested, tone: 'muted' },
    { label: 'Hung up', value: seri.outcomes.hungUp, tone: 'faint' },
  ];
}

/** Where the viewer stands: 1 for first; null when they are not on the board. */
export function rankOf(agents: Dashboard['agents'], agentId: number): number | null {
  const i = agents.findIndex((a) => a.agentId === agentId);
  return i === -1 ? null : i + 1;
}

const share = (part: number, whole: number) => `${whole > 0 ? (part / whole) * 100 : 0}%`;

function WholeTeam({ show }: { show: boolean }) {
  return show ? <span className="dash-chip">Whole team</span> : null;
}

export function DashboardPage() {
  const user = useAuth((s) => s.user)!;
  const [view, setView] = useState<DashboardView>('team');
  const [period, setPeriod] = useState<DashboardPeriod>('today');

  const fetcher = useCallback(() => getDashboard(period), [period]);
  const { data, loading, error, updatedAt, switching } = usePolling<Dashboard>(fetcher, {
    keepPreviousData: true,
    intervalMs: DASHBOARD_POLL_MS,
  });

  if (loading) {
    return (
      <div className="loading-block">
        <Spinner />
      </div>
    );
  }

  if (!data) return <Banner tone="error">{error ?? 'The dashboard could not be loaded.'}</Banner>;

  const me = view === 'me';
  const faded = switching ? ' is-switching' : '';
  const stats = topStats(data, view);
  const funnel = funnelSteps(data, view);
  const rank = rankOf(data.agents, user.id);
  const maxSold = Math.max(1, ...data.agents.map((a) => a.sold));
  const maxDay = Math.max(1, ...data.days.map((d) => d.leadsIn));
  const week = data.days.length <= 7;
  const daysIn = data.days.reduce((sum, d) => sum + d.leadsIn, 0);
  const daysSold = data.days.reduce((sum, d) => sum + d.sold, 0);
  const seri = seriRows(data.seri);
  const maxSeri = Math.max(1, ...seri.map((r) => r.value));

  return (
    <section className="dash">
      <div className="page-header">
        <div>
          <h1 className="page-title">Dashboard</h1>
          <p className="page-subtitle">
            {me ? 'Your own numbers, and where you stand on the team.' : 'How the whole team is doing.'}
          </p>
        </div>
        <div className="page-header__status">
          <div className="dash-switches">
            <Segmented label="Whose numbers" value={view} onChange={setView} options={VIEWS} />
            <Segmented label="Period" value={period} onChange={setPeriod} options={PERIODS} />
          </div>
          <LiveStatus updatedAt={updatedAt} paused={Boolean(error)} />
        </div>
      </div>

      {error && <Banner tone="warning">{error} Showing the last update.</Banner>}

      <div className={`card table-card stats${faded}`}>
        {stats.map((stat) => (
          <div key={stat.label} className="stats__item">
            <span className="stats__label">{stat.label}</span>
            <span className="stats__value tabular">{stat.value}</span>
            <span className="stats__sub">{stat.sub}</span>
          </div>
        ))}
      </div>

      <div className="dash-row">
        <section className={`card table-card${faded}`}>
          <header className="card-head">
            <h2 className="card-head__title">Leaderboard</h2>
            <span className="card-head__meta">
              {me
                ? rank === null
                  ? `Nothing of yours ${PERIOD_WHEN[period]} yet`
                  : `You're #${rank} of ${data.agents.length} ${PERIOD_WHEN[period]}`
                : `Best first, by sold · ${PERIOD_LABEL[period]}`}
            </span>
          </header>
          {data.agents.length === 0 ? (
            <p className="table-card__empty">No agents yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="table data-table dash-board">
                <thead>
                  <tr>
                    <th className="dash-board__rank">#</th>
                    <th>Agent</th>
                    <th>Sold</th>
                    <th className="right" title="Leads sold out of leads they spoke to on a call">Sold of talked to</th>
                    <th className="right">Calls</th>
                  </tr>
                </thead>
                <tbody>
                  {data.agents.map((agent, i) => {
                    const mine = me && agent.agentId === user.id;
                    return (
                      <tr key={agent.agentId} className={mine ? 'dash-board__me' : undefined}>
                        <td className="dash-board__rank tabular">{i + 1}</td>
                        <td>
                          <span className="dash-who">
                            <span className="cell-name">{agent.name}</span>
                            {mine && <span className="dash-you">You</span>}
                          </span>
                        </td>
                        <td>
                          <span className="dash-meter">
                            <span className="dash-bar">
                              <span
                                className={`dash-bar__fill${mine ? ' dash-bar__fill--me' : ''}`}
                                style={{ width: share(agent.sold, maxSold) }}
                              />
                            </span>
                            <span className="dash-meter__value tabular">{agent.sold}</span>
                          </span>
                        </td>
                        <td className="right tabular cell-muted">{rateText(agent.sold, agent.talkedTo)}</td>
                        <td className="right tabular cell-muted">{agent.callsMade}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={`card table-card${faded}`}>
          <header className="card-head">
            <h2 className="card-head__title">From lead to sale</h2>
            <span className="card-head__meta">{PERIOD_LABEL[period]}</span>
          </header>
          <div className="dash-body">
            <p className="dash-note">
              {me
                ? `What happened to the leads you picked up ${PERIOD_WHEN[period]}.`
                : `What happened to the leads that came in ${PERIOD_WHEN[period]}.`}
            </p>
            <ol className="dash-funnel">
              {funnel.map((step, i) => (
                <li key={step.label} className="dash-funnel__step">
                  <span className="dash-funnel__label">
                    <span>{step.label}</span>
                    <span className="tabular">
                      <strong>{step.value}</strong>
                      {step.share && <span className="dash-funnel__share"> · {step.share}</span>}
                    </span>
                  </span>
                  <span className="dash-funnel__track">
                    <span
                      className={`dash-funnel__fill${i === funnel.length - 1 ? ' dash-funnel__fill--sold' : ''}`}
                      style={{ width: step.width }}
                    />
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>

      <div className="dash-row">
        <section className={`card table-card${faded}`}>
          <header className="card-head">
            <h2 className="card-head__title">Leads per day</h2>
            <span className="card-head__meta dash-meta">
              {week ? 'Last 7 days' : 'Last 30 days'}
              <WholeTeam show={me} />
            </span>
          </header>
          <div className="dash-body">
            <div className="dash-legend">
              <span className="tabular">
                {daysIn} leads in · {daysSold} sold
              </span>
              <span className="dash-legend__keys">
                <span className="dash-key">
                  <span className="dash-key__swatch dash-key__swatch--in" aria-hidden="true" />
                  Leads in
                </span>
                <span className="dash-key">
                  <span className="dash-key__swatch dash-key__swatch--sold" aria-hidden="true" />
                  Sold
                </span>
              </span>
            </div>
            <div className={`dash-chart${week ? '' : ' dash-chart--month'}`}>
              {data.days.map((d, i) => {
                const today = i === data.days.length - 1;
                const label = `${today ? 'Today' : shortDay(d.day)}: ${d.leadsIn} leads in, ${d.sold} sold`;
                return (
                  <div key={d.day} className="dash-chart__col" title={label}>
                    {week && <span className="dash-chart__value tabular">{d.leadsIn}</span>}
                    <div
                      className={`dash-chart__bar${today ? ' dash-chart__bar--today' : ''}`}
                      style={{ height: `${(d.leadsIn / maxDay) * 88}%` }}
                      role="img"
                      aria-label={label}
                    >
                      <span className="dash-chart__sold" style={{ height: share(Math.min(d.sold, d.leadsIn), d.leadsIn) }} />
                    </div>
                  </div>
                );
              })}
            </div>
            <div className={`dash-chart__labels${week ? '' : ' dash-chart--month'}`} aria-hidden="true">
              {data.days.map((d, i) => (
                <span key={d.day} className={i === data.days.length - 1 ? 'dash-chart__today' : undefined}>
                  {chartLabel(i, data.days.length, d.day)}
                </span>
              ))}
            </div>
          </div>
        </section>

        <section className="card table-card">
          <header className="card-head">
            <h2 className="card-head__title">Queue right now</h2>
            <span className="card-head__meta dash-meta">
              {data.queue.reduce((sum, b) => sum + b.total, 0)} waiting
              <WholeTeam show={me} />
            </span>
          </header>
          <div className="dash-body dash-queue">
            {data.queue.map((bucket) => {
              const tiered = bucket.tiers.reduce((sum, t) => sum + t.n, 0);
              const untiered = bucket.total - tiered;
              return (
                <div key={bucket.key} className="dash-queue__bucket">
                  <div className="dash-queue__head">
                    <span className="cell-name">{bucket.name}</span>
                    <span className="cell-muted tabular">{bucket.total} waiting</span>
                  </div>
                  {tiered > 0 && (
                    <div className="dash-queue__bar" aria-hidden="true">
                      {bucket.tiers.map((t) =>
                        t.n > 0 ? (
                          <span key={t.name} className={`dash-queue__part dash-tier--${t.name.toLowerCase()}`} style={{ flexGrow: t.n }} />
                        ) : null
                      )}
                    </div>
                  )}
                  <div className="dash-tiers">
                    {bucket.tiers.map((t) => (
                      <div key={t.name} className={`dash-tile dash-tile--${t.name.toLowerCase()}`}>
                        <span className="dash-tile__name">{t.name}</span>
                        <span className="dash-tile__value tabular">{t.n}</span>
                      </div>
                    ))}
                  </div>
                  <p className="dash-note">
                    Waiting longest: {bucket.waitingSince ? formatAge(bucket.waitingSince) : 'nobody'}
                    {untiered > 0 && ` · ${untiered} with no tier`}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className={`card table-card${faded}`}>
        <header className="card-head">
          <h2 className="card-head__title">Seri's calls</h2>
          <span className="card-head__meta dash-meta">
            {PERIOD_LABEL[period]}
            <WholeTeam show={me} />
          </span>
        </header>
        <div className="dash-body dash-seri">
          <div className="dash-seri__made">
            <p className="dash-seri__total">
              <strong className="tabular">{data.seri.made}</strong> calls made ·{' '}
              <strong className="tabular">{data.seri.answered}</strong> answered ({percent(data.seri.answered, data.seri.made)})
            </p>
            {data.seri.made > 0 && (
              <div className="dash-seri__bar" aria-hidden="true">
                <span className="dash-seri__part dash-seri__part--answered" style={{ flexGrow: data.seri.answered }} />
                <span className="dash-seri__part dash-seri__part--voicemail" style={{ flexGrow: data.seri.voicemail }} />
                <span className="dash-seri__part dash-seri__part--none" style={{ flexGrow: data.seri.noAnswer }} />
              </div>
            )}
            <div className="dash-legend__keys">
              <span className="dash-key">
                <span className="dash-key__swatch dash-seri__part--answered" aria-hidden="true" />
                Answered <strong className="tabular">{data.seri.answered}</strong>
              </span>
              <span className="dash-key">
                <span className="dash-key__swatch dash-seri__part--voicemail" aria-hidden="true" />
                Voicemail <strong className="tabular">{data.seri.voicemail}</strong>
              </span>
              <span className="dash-key">
                <span className="dash-key__swatch dash-seri__part--none" aria-hidden="true" />
                No answer <strong className="tabular">{data.seri.noAnswer}</strong>
              </span>
            </div>
          </div>
          <div className="dash-seri__answered">
            <h3 className="dash-seri__title">When someone answered</h3>
            <ul className="dash-outcomes">
              {seri.map((row) => (
                <li key={row.label} className="dash-outcomes__row">
                  <span>{row.label}</span>
                  <span className="dash-bar">
                    <span className={`dash-bar__fill dash-tone--${row.tone}`} style={{ width: share(row.value, maxSeri) }} />
                  </span>
                  <strong className="right tabular">{row.value}</strong>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </section>
  );
}
