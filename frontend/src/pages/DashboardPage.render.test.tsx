/** The dashboard on screen - Team / Me, the leaderboard, the queue and Seri's card. DASHBOARD.md. */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Dashboard } from '../api/dashboard';
import type { PublicUser } from '../api/types';
import { useAuth } from '../auth/store';

const SAM: PublicUser = {
  id: 2,
  email: 'sam@example.com',
  name: 'Sam',
  role: 'agent',
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: '2026-09-01T00:00:00.000Z',
  takingCalls: false,
  takingCallsWhy: 'sign_in',
};

const DATA: Dashboard = {
  period: 'today',
  since: '2026-12-12T07:00:00.000Z',
  team: { leadsIn: 84, callsMade: 112, talkedTo: 41, sold: 9, callbacksDue: 14, callbacksOverdue: 3 },
  me: { pickedUp: 11, callsMade: 15, talkedTo: 6, sold: 2, callbacksDue: 3, callbacksOverdue: 1 },
  agents: [
    { agentId: 1, name: 'Maya', sold: 3, talkedTo: 8, callsMade: 19 },
    { agentId: 2, name: 'Sam', sold: 2, talkedTo: 6, callsMade: 15 },
    { agentId: 3, name: 'Leo', sold: 2, talkedTo: 7, callsMade: 17 },
  ],
  funnel: { leadsIn: 84, replied: 52, finished: 38, talkedTo: 27, sold: 9 },
  myFunnel: { pickedUp: 11, called: 10, talkedTo: 6, sold: 2 },
  days: [
    { day: '2026-12-06', leadsIn: 71, sold: 8 },
    { day: '2026-12-07', leadsIn: 78, sold: 9 },
    { day: '2026-12-08', leadsIn: 66, sold: 7 },
    { day: '2026-12-09', leadsIn: 69, sold: 8 },
    { day: '2026-12-10', leadsIn: 72, sold: 8 },
    { day: '2026-12-11', leadsIn: 72, sold: 9 },
    { day: '2026-12-12', leadsIn: 84, sold: 9 },
  ],
  queue: [
    {
      key: 'antibiotics',
      name: 'Antibiotics',
      total: 45,
      tiers: [
        { name: 'HOT', n: 12 },
        { name: 'WARM', n: 21 },
        { name: 'LOW', n: 9 },
      ],
      waitingSince: null,
    },
  ],
  seri: {
    made: 46,
    answered: 19,
    voicemail: 18,
    noAnswer: 9,
    outcomes: { transferred: 6, transferMissed: 0, callbackBooked: 5, linkSent: 4, notInterested: 3, hungUp: 1 },
  },
};

const getDashboard = vi.fn(async (_period: string) => DATA);
vi.mock('../api/dashboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/dashboard')>()),
  getDashboard: (period: string) => getDashboard(period),
}));

const { DashboardPage } = await import('./DashboardPage');

beforeEach(() => {
  getDashboard.mockClear();
  useAuth.setState({ status: 'authenticated', user: SAM });
});

async function shown() {
  render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>
  );
  await screen.findByText('Leaderboard');
}

const stat = (label: string) => {
  const item = screen.getByText(label, { selector: '.stats__label' }).closest('.stats__item') as HTMLElement;
  return within(item).getByText(/^\d+$/).textContent;
};

describe('Team', () => {
  it("opens on the team's numbers, today", async () => {
    await shown();
    expect(getDashboard).toHaveBeenCalledWith('today');
    expect(stat('Leads in')).toBe('84');
    expect(stat('Sold')).toBe('9');
    expect(screen.getByText('52 replied')).toBeDefined();
  });

  it('lists everyone, best first, with sold of talked to - nobody picked out', async () => {
    await shown();
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['Maya', 'Sam', 'Leo']);
    expect(within(rows[1]).getByText('2 of 6 · 33%')).toBeDefined();
    expect(screen.queryByText('You')).toBeNull();
    expect(screen.queryByText('Whole team')).toBeNull();
  });

  it('the queue by tier, and what Seri did', async () => {
    await shown();
    expect(screen.getByText('Antibiotics')).toBeDefined();
    expect(screen.getByText('3 with no tier', { exact: false })).toBeDefined();
    expect(screen.getByText('Sent to an agent')).toBeDefined();
    expect(screen.getByText('(41%)', { exact: false })).toBeDefined();
  });

  it('a bar per day, today named', async () => {
    await shown();
    expect(screen.getAllByRole('img', { name: /leads in/ })).toHaveLength(7);
    expect(screen.getByRole('img', { name: 'Today: 84 leads in, 9 sold' })).toBeDefined();
  });
});

describe('Me', () => {
  it("narrows the top numbers to the viewer's own, without asking again", async () => {
    await shown();
    fireEvent.click(screen.getByRole('radio', { name: 'Me' }));
    expect(stat('Picked up')).toBe('11');
    expect(screen.queryByText('Leads in', { selector: '.stats__label' })).toBeNull();
    expect(getDashboard).toHaveBeenCalledTimes(1);
  });

  it('picks out their row and says where they stand', async () => {
    await shown();
    fireEvent.click(screen.getByRole('radio', { name: 'Me' }));
    const me = screen.getByText('You').closest('tr') as HTMLElement;
    expect(me.className).toContain('dash-board__me');
    expect(screen.getByText("You're #2 of 3 today")).toBeDefined();
  });

  it('marks what belongs to everyone', async () => {
    await shown();
    fireEvent.click(screen.getByRole('radio', { name: 'Me' }));
    expect(screen.getAllByText('Whole team')).toHaveLength(3);
  });
});

describe('the period', () => {
  it('asks again for 30 days', async () => {
    await shown();
    fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
    // The switch's thumb starts gliding a frame after the click (Segmented): let that frame run inside act.
    await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
    await vi.waitFor(() => expect(getDashboard).toHaveBeenLastCalledWith('30d'));
    // The old numbers stay, faded, until the new ones land - then the page is whole again.
    await vi.waitFor(() => expect(document.querySelector('.is-switching')).toBeNull());
  });
});
