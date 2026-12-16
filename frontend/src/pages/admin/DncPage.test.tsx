/**
 * Admin > DNC list's words for why a number is blocked - ADMIN.md, "DNC list". A
 * list customer removed from a list (C24) is blocked as `list_removed`, usually
 * with no lead.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DncResult } from '../../api/admin';
import { DncPage } from './DncPage';

const getDnc = vi.fn();
vi.mock('../../api/admin', () => ({ getDnc: (...a: unknown[]) => getDnc(...a) }));

afterEach(cleanup);

const row = (reason: string, lead: { id: number; name: string } | null) => ({
  phone: '+15555550901',
  reason,
  addedAt: '2026-12-16T09:00:00.000Z',
  releasedAt: null,
  releasedReason: null,
  blocked: true,
  lead,
});

describe('why a number is blocked, in words', () => {
  it('a list customer removed: "Removed from a list", with no lead', async () => {
    const result: DncResult = {
      rows: [row('list_removed', null), row('agent_disposition', { id: 7, name: 'Test Lead' })],
      total: 2,
      page: 1,
      limit: 50,
      counts: { all: 2, blocked: 2, released: 0 },
    };
    getDnc.mockResolvedValue(result);
    render(
      <MemoryRouter>
        <DncPage />
      </MemoryRouter>
    );
    const rows = (await screen.findAllByRole('row')).slice(1);
    expect(within(rows[0]).getByText('Removed from a list')).toBeTruthy();
    expect(within(rows[0]).getByText('No lead')).toBeTruthy();
    expect(within(rows[1]).getByText('Agent set DNC')).toBeTruthy();
  });
});
