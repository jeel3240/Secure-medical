/**
 * Admin > Leads with buckets (B29): the Bucket column and filter, shown only
 * with more than one bucket, and a bucket in the address never sent unchecked.
 * The rest of the view in the address is `lib/leads-view.test.ts`; the SQL is
 * backend/scripts/admin-leads-live-check.ts.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminLead, AdminLeadBucket, AdminLeadsQuery, AdminLeadsResponse } from '../../api/leads';
import { LeadsPage } from './LeadsPage';

const listAdminLeads = vi.fn<[AdminLeadsQuery], Promise<AdminLeadsResponse>>();
vi.mock('../../api/leads', () => ({
  listAdminLeads: (query: AdminLeadsQuery) => listAdminLeads(query),
}));

const ANTIBIOTICS = { key: 'antibiotics', name: 'Antibiotics' };
const WEIGHT_LOSS = { key: 'weightloss', name: 'Weight loss' };

const row = (id: number, firstName: string, bucket: AdminLeadBucket | null): AdminLead => ({
  id,
  phone: `+1555100000${id}`,
  firstName,
  lastName: 'Miller',
  source: 'API',
  receivedAt: '2026-11-30T12:00:00.000Z',
  status: 'ready',
  step: 'done',
  score: 90,
  tier: 'HOT',
  lastActivityAt: null,
  lastActivityDirection: null,
  call: null,
  bucket,
});

const answer = (leads: AdminLead[], buckets: AdminLeadBucket[]): AdminLeadsResponse => ({
  leads,
  total: leads.length,
  counts: { all: leads.length, ready: leads.length },
  page: 1,
  pageSize: 50,
  sources: ['API'],
  buckets,
  poll: { at: null, intervalSeconds: 30 },
});

/** Where the page has put the view - its address. */
function Address() {
  return <output data-testid="address">{useLocation().search}</output>;
}

function open(address = '/admin/leads') {
  render(
    <MemoryRouter initialEntries={[address]}>
      <LeadsPage />
      <Address />
    </MemoryRouter>
  );
}

const lastAsked = () => listAdminLeads.mock.calls[listAdminLeads.mock.calls.length - 1][0];

describe('buckets on Admin > Leads (B29)', () => {
  beforeEach(() => {
    listAdminLeads.mockReset();
  });

  it('one bucket: no Bucket column, no Bucket filter - the page as it was', async () => {
    listAdminLeads.mockResolvedValue(answer([row(1, 'Jordan', ANTIBIOTICS)], [ANTIBIOTICS]));
    open();
    await screen.findByText('Jordan M.');
    expect(screen.queryByRole('columnheader', { name: 'Bucket' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Bucket' })).toBeNull();
  });

  it('two: a Bucket column after Lead with each lead\'s - a hyphen for none - and a filter of every bucket', async () => {
    listAdminLeads.mockResolvedValue(
      answer([row(1, 'Jordan', ANTIBIOTICS), row(2, 'Wendy', WEIGHT_LOSS), row(3, 'Nobody', null)], [ANTIBIOTICS, WEIGHT_LOSS])
    );
    open();
    await screen.findByText('Wendy M.');
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headers.slice(1, 4)).toEqual(['Lead', 'Bucket', 'Status']);
    const bucketCells = screen.getAllByRole('row').slice(1).map((r) => r.querySelectorAll('td')[2].textContent);
    expect(bucketCells).toEqual(['Antibiotics', 'Weight loss', '-']);
    const filter = screen.getByRole('combobox', { name: 'Bucket' });
    expect([...filter.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['All buckets', 'Antibiotics', 'Weight loss']);
  });

  it('choosing one asks for that bucket alone, and keeps it in the address', async () => {
    listAdminLeads.mockResolvedValue(answer([row(1, 'Jordan', ANTIBIOTICS)], [ANTIBIOTICS, WEIGHT_LOSS]));
    open();
    expect(lastAsked().bucket).toBeUndefined();
    fireEvent.change(await screen.findByRole('combobox', { name: 'Bucket' }), { target: { value: 'weightloss' } });
    await waitFor(() => expect(lastAsked().bucket).toEqual(['weightloss']));
    expect(screen.getByTestId('address').textContent).toBe('?bucket=weightloss');
  });

  it('a bucket in the address: held back until the buckets are known, then asked for - the list without it never shown', async () => {
    listAdminLeads.mockImplementation(async (query) =>
      query.bucket ? answer([row(2, 'Wendy', WEIGHT_LOSS)], [ANTIBIOTICS, WEIGHT_LOSS]) : answer([row(1, 'Jordan', ANTIBIOTICS)], [ANTIBIOTICS, WEIGHT_LOSS])
    );
    open('/admin/leads?bucket=weightloss&status=ready');
    await screen.findByText('Wendy M.');
    expect(listAdminLeads.mock.calls.map(([q]) => q.bucket)).toEqual([undefined, ['weightloss']]);
    expect(listAdminLeads.mock.calls[0][0].status).toBe('ready');
    expect(screen.queryByText('Jordan M.')).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Bucket' }) as HTMLSelectElement).value).toBe('weightloss');
  });

  it('the first answer, the bucket held back from it, is not shown while the bucket\'s own is on its way', async () => {
    let filtered: (value: AdminLeadsResponse) => void = () => {};
    listAdminLeads.mockImplementation((query) =>
      query.bucket
        ? new Promise((resolve) => (filtered = resolve))
        : Promise.resolve(answer([row(1, 'Jordan', ANTIBIOTICS)], [ANTIBIOTICS, WEIGHT_LOSS]))
    );
    open('/admin/leads?bucket=weightloss');
    await waitFor(() => expect(listAdminLeads).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Jordan M.')).toBeNull();
    filtered(answer([row(2, 'Wendy', WEIGHT_LOSS)], [ANTIBIOTICS, WEIGHT_LOSS]));
    await screen.findByText('Wendy M.');
  });

  it('one in the address that is not a bucket: never sent - every lead, as any unrecognised filter', async () => {
    listAdminLeads.mockResolvedValue(answer([row(1, 'Jordan', ANTIBIOTICS)], [ANTIBIOTICS, WEIGHT_LOSS]));
    open('/admin/leads?bucket=skincare');
    await screen.findByText('Jordan M.');
    expect(listAdminLeads.mock.calls.every(([q]) => q.bucket === undefined)).toBe(true);
    expect((screen.getByRole('combobox', { name: 'Bucket' }) as HTMLSelectElement).value).toBe('');
  });
});

describe('the source in words (E05)', () => {
  beforeEach(() => {
    listAdminLeads.mockReset();
  });

  it('"Pay per call" in the row and the filter - the filter asking, and the address keeping, the raw value', async () => {
    listAdminLeads.mockResolvedValue({ ...answer([{ ...row(1, 'Jordan', ANTIBIOTICS), source: 'pay_per_call' }], [ANTIBIOTICS]), sources: ['pay_per_call'] });
    open();
    await screen.findByText('Jordan M.');
    expect(screen.getAllByText('Pay per call').length).toBe(2);
    fireEvent.change(screen.getByRole('combobox', { name: 'Source' }), { target: { value: 'pay_per_call' } });
    await waitFor(() => expect(lastAsked().source).toEqual(['pay_per_call']));
    expect(screen.getByTestId('address').textContent).toContain('source=pay_per_call');
  });
});
