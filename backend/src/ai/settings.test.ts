/**
 * The AI agent's switch - A01, per bucket since B35, docs/AI-AGENT.md section 7.
 * A stand-in for the database: what is under test is when a missing key turns
 * an on switch off, what the command takes and what it refuses. Writing the
 * switch, and its record, are proved against a real Postgres in
 * scripts/activity-live-check.ts; each call following its bucket's switch, in
 * scripts/ai-agent-live-check.ts and scripts/auto-dial-live-check.ts.
 */
import * as logModule from '../lib/log';
import { onWithKey, parseSwitchArgs, readAiAgentOnAnywhere, switchRefusal } from './settings';

/** A stand-in for the database's answer: whether any bucket has her switched on. */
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

  it('on without a key: no - the script - and ai_agent.no_key logged once, not on every call', async () => {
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

describe('the dialler\'s question - Seri on in any bucket (B35)', () => {
  it('on in one, with a key: yes', async () => {
    expect(await readAiAgentOnAnywhere(buckets(true), 'sk-test')).toBe(true);
  });

  it('off in every bucket, or no key: no', async () => {
    jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    expect(await readAiAgentOnAnywhere(buckets(false), 'sk-test')).toBe(false);
    expect(await readAiAgentOnAnywhere(buckets(true), '')).toBe(false);
    jest.restoreAllMocks();
  });
});

describe('the command', () => {
  it('takes a bucket and on or off - the key in lower case', () => {
    expect(parseSwitchArgs(['antibiotics', 'on'])).toEqual({ key: 'antibiotics', to: 'on' });
    expect(parseSwitchArgs(['WeightLoss', 'off'])).toEqual({ key: 'weightloss', to: 'off' });
  });

  it('refuses anything else - the old one-word form among them', () => {
    for (const args of [[], ['on'], ['off'], ['antibiotics'], ['antibiotics', 'ON'], ['antibiotics', 'yes'], ['antibiotics', 'on', 'off'], ['', 'on'], [' ', 'on']]) {
      expect(parseSwitchArgs(args)).toBeNull();
    }
  });

  it('refuses on without a key, or for a bucket with no knowledge pack - off is always allowed', () => {
    expect(switchRefusal('on', '', true)).toBe('no_key');
    expect(switchRefusal('on', '  ', true)).toBe('no_key');
    expect(switchRefusal('on', '', false)).toBe('no_key');
    expect(switchRefusal('on', 'sk-test', false)).toBe('no_pack');
    expect(switchRefusal('on', 'sk-test', true)).toBeNull();
    expect(switchRefusal('off', '', false)).toBeNull();
  });
});

describe('the key never reaches a log line', () => {
  it('a field holding it is redacted, whatever it is called', () => {
    const out = logModule.redact({ openaiApiKey: 'sk-secret', OPENAI_API_KEY: 'sk-secret', apiKey: 'sk-secret' });
    expect(out).toEqual({ openaiApiKey: '[redacted]', OPENAI_API_KEY: '[redacted]', apiKey: '[redacted]' });
  });
});
