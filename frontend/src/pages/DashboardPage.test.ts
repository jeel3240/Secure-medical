/** The dashboard's numbers and labels, worked out before they are drawn - DASHBOARD.md. */
import { describe, expect, it } from 'vitest';
import type { Dashboard } from '../api/dashboard';
import { chartLabel, funnelSteps, percent, rankOf, rateText, seriRows, shortDay, topStats } from './DashboardPage';

const DATA: Dashboard = {
  period: 'today',
  since: '2026-12-12T07:00:00.000Z',
  team: { leadsIn: 84, callsMade: 112, talkedTo: 41, sold: 9, callbacksDue: 14, callbacksOverdue: 3 },
  me: { pickedUp: 11, callsMade: 15, talkedTo: 6, sold: 2, callbacksDue: 3, callbacksOverdue: 1 },
  agents: [
    { agentId: 1, name: 'Maya', sold: 3, talkedTo: 8, callsMade: 19 },
    { agentId: 2, name: 'Sam', sold: 2, talkedTo: 6, callsMade: 15 },
  ],
  funnel: { leadsIn: 84, replied: 52, finished: 38, talkedTo: 27, sold: 9 },
  myFunnel: { pickedUp: 11, called: 10, talkedTo: 6, sold: 2 },
  days: [],
  queue: [],
  seri: {
    made: 46,
    answered: 19,
    voicemail: 18,
    noAnswer: 9,
    outcomes: { transferred: 6, transferMissed: 1, callbackBooked: 5, linkSent: 4, notInterested: 2, hungUp: 1 },
  },
};

describe('the numbers across the top', () => {
  it("for the team: leads in with how many replied, and sold as a share of talked to", () => {
    const stats = topStats(DATA, 'team');
    expect(stats.map((s) => s.label)).toEqual(['Leads in', 'Calls made', 'Talked to', 'Sold', 'Callbacks due today']);
    expect(stats[0]).toEqual({ label: 'Leads in', value: 84, sub: '52 replied' });
    expect(stats[3].sub).toBe('22% of talked to');
    expect(stats[4].sub).toBe('3 overdue');
  });

  it("for Me: the viewer's own, picked up in place of leads in", () => {
    const stats = topStats(DATA, 'me');
    expect(stats.map((s) => [s.label, s.value])).toEqual([
      ['Picked up', 11],
      ['Calls made', 15],
      ['Talked to', 6],
      ['Sold', 2],
      ['Your callbacks due today', 3],
    ]);
    expect(stats[3].sub).toBe('33% of talked to');
  });
});

describe('from lead to sale', () => {
  it("the team's: five steps, each a share of the leads in", () => {
    const steps = funnelSteps(DATA, 'team');
    expect(steps.map((s) => [s.label, s.value, s.share])).toEqual([
      ['Leads in', 84, null],
      ['Replied', 52, '62%'],
      ['Finished questions', 38, '45%'],
      ['Talked to an agent', 27, '32%'],
      ['Sold', 9, '11%'],
    ]);
    expect(steps[0].width).toBe('100%');
  });

  it("Me's: the leads they picked up", () => {
    expect(funnelSteps(DATA, 'me').map((s) => s.label)).toEqual(['Picked up', 'Called', 'Talked to', 'Sold']);
  });

  it('a step with something in it is never drawn empty, and none is wider than the first', () => {
    const tiny = { ...DATA, funnel: { leadsIn: 1000, replied: 1, finished: 0, talkedTo: 1200, sold: 0 } };
    const widths = funnelSteps(tiny, 'team').map((s) => s.width);
    expect(widths).toEqual(['100%', '2%', '0%', '100%', '0%']);
  });

  it('nothing at all draws nothing, never NaN', () => {
    const none = { ...DATA, funnel: { leadsIn: 0, replied: 0, finished: 0, talkedTo: 0, sold: 0 } };
    expect(funnelSteps(none, 'team').map((s) => [s.width, s.share])).toEqual([
      ['0%', null],
      ['0%', '0%'],
      ['0%', '0%'],
      ['0%', '0%'],
      ['0%', '0%'],
    ]);
  });
});

describe('the leaderboard', () => {
  it('shows sold out of talked to, and "-" for someone who spoke to nobody', () => {
    expect(rateText(2, 6)).toBe('2 of 6 · 33%');
    expect(rateText(0, 0)).toBe('-');
  });

  it("finds the viewer's place, or none", () => {
    expect(rankOf(DATA.agents, 2)).toBe(2);
    expect(rankOf(DATA.agents, 99)).toBeNull();
  });

  it('a percentage of nothing is 0%', () => {
    expect(percent(3, 0)).toBe('0%');
  });
});

describe('the days of the chart', () => {
  it('reads a calendar day as written, whatever the zone', () => {
    expect(shortDay('2026-12-06')).toBe('Dec 6');
    expect(shortDay('2027-01-01')).toBe('Jan 1');
  });

  it('a week: every day named, today as Today', () => {
    const days = ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
    expect(days.map((d, i) => chartLabel(i, 7, d))).toEqual(['Dec 6', 'Dec 7', 'Dec 8', 'Dec 9', 'Dec 10', 'Dec 11', 'Today']);
  });

  it('thirty days: every fifth, counted back from today', () => {
    const labels = Array.from({ length: 30 }, (_, i) => chartLabel(i, 30, `2026-12-${String((i % 28) + 1).padStart(2, '0')}`));
    expect(labels[29]).toBe('Today');
    expect(labels.filter(Boolean)).toHaveLength(6);
    expect(labels[24]).not.toBe('');
    expect(labels[28]).toBe('');
  });
});

describe("Seri's calls", () => {
  it('lists what happened on an answered call, in order', () => {
    expect(seriRows(DATA.seri).map((r) => [r.label, r.value])).toEqual([
      ['Sent to an agent', 6],
      ['Transfer missed', 1],
      ['Callback booked', 5],
      ['Link sent', 4],
      ['Not interested', 2],
      ['Hung up', 1],
    ]);
  });
});
