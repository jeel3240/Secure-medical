/** A bucket's switches as Admin > Configuration asks the server for them - its texts and calls (B32), its calls Seri's too since B58. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setBucketCalls, setBucketTexts } from './admin';

const post = vi.fn();
vi.mock('./client', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));

describe("a bucket's switches, as asked of the server", () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { on: true, changed: true } });
  });

  it('names the bucket and the switch in the address, with on or off', async () => {
    expect(await setBucketCalls('antibiotics', true)).toEqual({ on: true, changed: true });
    await setBucketTexts('weightloss', false);
    expect(post.mock.calls).toEqual([
      ['/admin/config/buckets/antibiotics/calls', { on: true }],
      ['/admin/config/buckets/weightloss/texts', { on: false }],
    ]);
  });

  it('a key with characters an address cannot hold is escaped, never read as a path', async () => {
    await setBucketCalls('skin/care', true);
    expect(post.mock.calls[0][0]).toBe('/admin/config/buckets/skin%2Fcare/calls');
  });

  it('Seri has no switch of her own to ask for - one switch since B58', async () => {
    const admin = await import('./admin');
    expect('setAiAgent' in admin).toBe(false);
  });
});
