/** Seri's switch as the Seri card asks the server for it - a bucket's (B35). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setAiAgent } from './admin';

const post = vi.fn();
vi.mock('./client', () => ({ api: { post: (...args: unknown[]) => post(...args) } }));

describe("Seri's switch, as asked of the server", () => {
  beforeEach(() => {
    post.mockReset();
    post.mockResolvedValue({ data: { on: true, changed: true } });
  });

  it('names the bucket in the address, with on or off', async () => {
    expect(await setAiAgent('antibiotics', true)).toEqual({ on: true, changed: true });
    await setAiAgent('weightloss', false);
    expect(post.mock.calls).toEqual([
      ['/admin/config/buckets/antibiotics/ai-agent', { on: true }],
      ['/admin/config/buckets/weightloss/ai-agent', { on: false }],
    ]);
  });

  it('a key with characters an address cannot hold is escaped, never read as a path', async () => {
    await setAiAgent('skin/care', true);
    expect(post.mock.calls[0][0]).toBe('/admin/config/buckets/skin%2Fcare/ai-agent');
  });
});
