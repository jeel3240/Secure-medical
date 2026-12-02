/**
 * Whether Seri can take calls, before the robot places any - A17,
 * docs/AI-AGENT.md section 6. OpenAI is a local server here, answering as
 * OpenAI does; the fallback streak's SQL is proved in
 * scripts/ai-agent-live-check.ts.
 */
import http from 'http';
import type { AddressInfo } from 'net';
import { cachedProbe, openAiProbe, seriReadiness, type Probe } from './health';

/** A stand-in for OpenAI: every request gets `status` and `body`. Returns what it was asked. */
async function withOpenAi<T>(status: number, body: unknown, run: (asked: unknown[]) => Promise<T>): Promise<T> {
  const asked: unknown[] = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => {
      asked.push({ path: req.url, body: JSON.parse(data || '{}') });
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const before = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  try {
    return await run(asked);
  } finally {
    if (before === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = before;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const COMPLETION = {
  id: 'chatcmpl-1',
  object: 'chat.completion',
  created: 0,
  model: 'gpt-4.1-mini',
  choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'length' }],
};

describe('asking OpenAI', () => {
  it('answers: up - one word asked of each of her two models, speak\'s and the understand step\'s (A30)', async () => {
    await withOpenAi(200, COMPLETION, async (asked) => {
      expect(await openAiProbe('sk-test')()).toEqual({ ok: true });
      expect(asked).toHaveLength(2);
      expect(asked).toEqual(
        expect.arrayContaining([
          {
            path: '/v1/chat/completions',
            body: { model: 'gpt-4.1-mini', messages: [{ role: 'user', content: 'Say OK.' }], max_completion_tokens: 1 },
          },
          {
            path: '/v1/chat/completions',
            body: { model: 'gpt-5.4-mini', reasoning_effort: 'none', messages: [{ role: 'user', content: 'Say OK.' }], max_completion_tokens: 16 },
          },
        ])
      );
    });
  });

  it('refuses the key: down, with its status and code - never its message, which quotes the key', async () => {
    const refused = { error: { message: 'Incorrect API key provided: sk-abc*****xyz', type: 'invalid_request_error', code: 'invalid_api_key' } };
    await withOpenAi(401, refused, async () => {
      expect(await openAiProbe('sk-abc-wrong-xyz')()).toEqual({ ok: false, err: 'OpenAI 401 invalid_api_key' });
    });
  });

  it('fails: down, once - no retries', async () => {
    await withOpenAi(500, { error: { message: 'boom', type: 'server_error' } }, async (asked) => {
      expect(await openAiProbe('sk-test')()).toEqual({ ok: false, err: 'OpenAI 500 server_error' });
      // Down at the first failure; each model asked at most once, never again.
      const models = asked.map((a) => (a as { body: { model: string } }).body.model);
      expect(models.length).toBeGreaterThanOrEqual(1);
      expect(new Set(models).size).toBe(models.length);
    });
  });
});

describe('asked at most once a minute', () => {
  const up: Probe = { ok: true };
  const down: Probe = { ok: false, err: 'OpenAI 503' };

  it('the answer, up or down, is kept for a minute, then asked again', async () => {
    let clock = 0;
    const probe = jest.fn<Promise<Probe>, []>().mockResolvedValueOnce(down).mockResolvedValueOnce(up);
    const check = cachedProbe(probe, { now: () => clock });
    expect(await check()).toEqual(down);
    clock = 59_999;
    expect(await check()).toEqual(down);
    expect(probe).toHaveBeenCalledTimes(1);
    clock = 60_000;
    expect(await check()).toEqual(up);
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('two looks at once share one request', async () => {
    let release: (p: Probe) => void = () => undefined;
    const probe = jest.fn(() => new Promise<Probe>((resolve) => (release = resolve)));
    const check = cachedProbe(probe);
    const both = Promise.all([check(), check()]);
    release(up);
    expect(await both).toEqual([up, up]);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('a probe that throws is down', async () => {
    const check = cachedProbe(async () => {
      throw new Error('no network');
    });
    expect(await check()).toEqual({ ok: false, err: 'OpenAI failed' });
  });
});

describe('Seri\'s readiness, for the robot - per bucket (B41)', () => {
  /** Her buckets, those paused for fallbacks, and OpenAI's answer - and what was asked, in order. */
  const asked = (buckets: number[], paused: number[], probe: Probe) => {
    const calls: string[] = [];
    const ready = seriReadiness({
      buckets: async () => (calls.push('buckets'), buckets),
      paused: async (bucketId) => (calls.push(`paused ${bucketId}`), paused.includes(bucketId)),
      probe: async () => (calls.push('probe'), probe),
    });
    return { calls, ready };
  };
  const UP: Probe = { ok: true };
  const DOWN: Probe = { ok: false, err: 'OpenAI timed out' };

  it('no bucket whose calls go to her: nothing else asked - OpenAI is never reached for the script', async () => {
    const { calls, ready } = asked([], [], DOWN);
    expect(await ready()).toEqual({ held: [], err: null });
    expect(calls).toEqual(['buckets']);
  });

  it('her buckets ready: none held back', async () => {
    const { calls, ready } = asked([1, 2], [], UP);
    expect(await ready()).toEqual({ held: [], err: null });
    expect(calls).toEqual(['buckets', 'paused 1', 'paused 2', 'probe']);
  });

  it('three fallbacks in bucket 1: it alone held back, bucket 2 called', async () => {
    const { ready } = asked([1, 2], [1], UP);
    expect(await ready()).toEqual({ held: [{ bucketId: 1, why: 'ai_fallbacks' }], err: null });
  });

  it('every bucket of hers paused: OpenAI not asked meanwhile', async () => {
    const { calls, ready } = asked([1, 2], [1, 2], DOWN);
    expect(await ready()).toEqual({
      held: [
        { bucketId: 1, why: 'ai_fallbacks' },
        { bucketId: 2, why: 'ai_fallbacks' },
      ],
      err: null,
    });
    expect(calls).not.toContain('probe');
  });

  it('OpenAI down: every bucket of hers held back - it is the same for all - with why', async () => {
    const { calls, ready } = asked([1, 3], [], DOWN);
    expect(await ready()).toEqual({
      held: [
        { bucketId: 1, why: 'openai_down' },
        { bucketId: 3, why: 'openai_down' },
      ],
      err: 'OpenAI timed out',
    });
    expect(calls.filter((c) => c === 'probe')).toHaveLength(1);
  });

  it('one paused, OpenAI down for the rest: each for its own reason, in bucket order', async () => {
    const { ready } = asked([1, 2, 3], [2], DOWN);
    expect(await ready()).toEqual({
      held: [
        { bucketId: 1, why: 'openai_down' },
        { bucketId: 2, why: 'ai_fallbacks' },
        { bucketId: 3, why: 'openai_down' },
      ],
      err: 'OpenAI timed out',
    });
  });
});
