/** Admin > Leads as the screen asks the server for it - the Bucket filter (B29). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listAdminLeads } from './leads';

const get = vi.fn();
vi.mock('./client', () => ({ api: { get: (...args: unknown[]) => get(...args) } }));

describe('Admin > Leads, as asked of the server', () => {
  beforeEach(() => {
    get.mockReset();
    get.mockResolvedValue({ data: {} });
  });

  it('buckets as one comma-separated list, beside the other filters (B29)', async () => {
    await listAdminLeads({ status: 'needs_review', bucket: ['antibiotics', 'weightloss'] });
    expect(get).toHaveBeenCalledWith('/admin/leads', { params: { status: 'needs_review', bucket: 'antibiotics,weightloss' } });
  });

  it('no bucket asked for: none sent', async () => {
    await listAdminLeads({ bucket: [] });
    await listAdminLeads({});
    expect(get.mock.calls.map(([, options]) => options.params)).toEqual([{}, {}]);
  });
});
