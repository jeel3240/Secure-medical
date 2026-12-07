/**
 * Which buckets' calls Seri takes - docs/AI-AGENT.md section 7: since B58 a
 * bucket's calls switch is hers too, so a bucket with its calls on and a pack.
 * A stand-in for the database: what is under test is when a missing key turns
 * on into off. The switch, its record and its refusals are `switchCalls` and
 * `callsRefusal` (core/bucket-args.test.ts), proved against a real Postgres in
 * scripts/activity-live-check.ts; each call following its bucket's switch, in
 * scripts/ai-agent-live-check.ts and scripts/auto-dial-live-check.ts.
 */
import * as logModule from '../lib/log';
import { onWithKey, readSeriCallsAnywhere, seriBucketIds } from './settings';

/** A stand-in for the database's answer: whether any bucket has its calls on with a pack. */
const buckets = (anyOn: boolean) => ({
  query: async () => ({ rows: [{ on: anyOn }], rowCount: 1 }),
});

describe('whether a switch that says on is followed', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('on, with a key: yes', () => {
    expect(onWithKey(true, 'sk-test')).toBe(true);
  });

  it('off: no, key or not - and nothing logged', () => {
    expect(onWithKey(false, 'sk-test')).toBe(false);
    expect(onWithKey(false, '')).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it('on without a key: no - nobody is called - and ai_agent.no_key logged once, not on every call', async () => {
    await jest.isolateModulesAsync(async () => {
      const fresh = await import('./settings');
      const freshLog = await import('../lib/log');
      const freshWarn = jest.spyOn(freshLog.log, 'warn').mockImplementation(() => undefined);
      expect(fresh.onWithKey(true, '')).toBe(false);
      expect(fresh.onWithKey(true, '   ')).toBe(false);
      expect(freshWarn.mock.calls).toEqual([['ai_agent.no_key']]);
      freshWarn.mockRestore();
    });
  });
});

describe('the dialler\'s question - Seri takes calls in any bucket (B58)', () => {
  it('a bucket with its calls on and a pack, with a key: yes', async () => {
    expect(await readSeriCallsAnywhere(buckets(true), 'sk-test')).toBe(true);
  });

  it('none, or no key: no', async () => {
    jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    expect(await readSeriCallsAnywhere(buckets(false), 'sk-test')).toBe(false);
    expect(await readSeriCallsAnywhere(buckets(true), '')).toBe(false);
    jest.restoreAllMocks();
  });

  it('asks for calls on with a pack - the one switch, no switch of her own', async () => {
    const asked: string[] = [];
    const q = { query: async (sql: string) => (asked.push(sql), { rows: [{ on: true }], rowCount: 1 }) };
    await readSeriCallsAnywhere(q, 'sk-test');
    expect(asked[0]).toContain('b.calls_on AND b.knowledge_key IS NOT NULL');
    expect(asked[0]).not.toContain('ai_agent_on');
  });
});

describe('the buckets her health is asked for (B41)', () => {
  const ids = (rows: { id: number }[]) => ({ query: async () => ({ rows, rowCount: rows.length }) });

  it('each with its calls on and a pack, by id - with her key', async () => {
    expect(await seriBucketIds(ids([{ id: 1 }, { id: 3 }]), 'sk-test')).toEqual([1, 3]);
  });

  it('none without her key', async () => {
    jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    expect(await seriBucketIds(ids([{ id: 1 }]), '')).toEqual([]);
    jest.restoreAllMocks();
  });
});

describe('the key never reaches a log line', () => {
  it('a field holding it is redacted, whatever it is called', () => {
    const out = logModule.redact({ openaiApiKey: 'sk-secret', OPENAI_API_KEY: 'sk-secret', apiKey: 'sk-secret' });
    expect(out).toEqual({ openaiApiKey: '[redacted]', OPENAI_API_KEY: '[redacted]', apiKey: '[redacted]' });
  });
});
