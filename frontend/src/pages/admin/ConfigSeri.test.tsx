/**
 * Seri's switch on Admin > Configuration's Calls tab - Jeel, 2026-11-24, the
 * shown bucket's since B35: what the card says in each state, and that its
 * toggle (B57) asks first, then switches that bucket and shows the new state. And
 * the bucket picker (B31): hidden with one bucket; with more, picking one changes
 * every card that is the bucket's, Seri's with them. The texts and calls
 * switches beside hers (B32) are ConfigSwitches.test.tsx's.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminConfig } from '../../api/admin';

let config: AdminConfig;
/** Each bucket's configuration, by key - for the picker's tests; null: every request gets `config`. */
let byBucket: Record<string, AdminConfig> | null = null;
const setAiAgent = vi.fn(async (_bucketKey: string, on: boolean) => {
  config = { ...config, aiAgent: { ...config.aiAgent, on } };
  return { on, changed: true };
});
/** The server's refusal of a bucket that is not one. */
const invalidBucket = () =>
  new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 400,
    data: { error: 'invalid_bucket', message: 'Bucket must be one of: antibiotics, haircare.' },
  } as AxiosResponse);
const getConfig = vi.fn(async (bucket?: string): Promise<AdminConfig> => {
  if (!byBucket) return config;
  if (bucket === undefined) return Object.values(byBucket)[0];
  if (!byBucket[bucket]) throw invalidBucket();
  return byBucket[bucket];
});
vi.mock('../../api/admin', () => ({
  getConfig: (bucket?: string) => getConfig(bucket),
  setAiAgent: (bucketKey: string, on: boolean) => setAiAgent(bucketKey, on),
  setBucketTexts: vi.fn(),
  setBucketCalls: vi.fn(),
}));

/** Antibiotics, with its pack - as production has it. */
const seri = (over: Partial<AdminConfig['aiAgent']>): AdminConfig['aiAgent'] => ({
  bucket: { key: 'antibiotics', name: 'Antibiotics' },
  on: false,
  keySet: true,
  packed: true,
  ...over,
});

const { ConfigPage, seriState } = await import('./ConfigPage');

function makeConfig(aiAgent: AdminConfig['aiAgent'], autoCalls = true): AdminConfig {
  return {
    bucket: aiAgent.bucket,
    buckets: [aiAgent.bucket],
    messages: [],
    scoring: { awards: [], questions: [], maxScore: 0 },
    flow: null,
    tiers: [],
    settings: { expiryDays: 7, maxInvalidBeforeReview: 1, segmentLimit: 160 },
    longestFirstName: 'there',
    longestNameIsFallback: true,
    callLines: { voice: 'Google.en-US-Chirp3-HD-Kore', lines: [] },
    callSettings: {
      on: autoCalls,
      startMinute: 660,
      endMinute: 1020,
      timeZone: 'America/Phoenix',
      days: ['mon', 'tue', 'wed', 'thu', 'fri'],
      waitMinutes: 60,
      ringSeconds: 25,
      offerRingSeconds: 20,
      holdMaxMinutes: 10,
      callsPerPerson: 5,
      callbackNumber: null,
    },
    aiAgent,
    texts: { on: true, group: 'Antibiotics', groupMissing: false, sending: true },
    calls: { on: true },
  };
}

/** Seri's card - the Calls tab has the bucket's Calls card beside it, with its own toggle (B32). */
const seriCard = async () => (await screen.findByRole('heading', { name: /^Seri/ })).closest('section') as HTMLElement;
/** Seri's on/off toggle (B57). */
const seriToggle = async () => within(await seriCard()).getByRole('switch', { name: 'Seri' }) as HTMLButtonElement;
const isOn = (toggle: HTMLElement) => toggle.getAttribute('aria-checked') === 'true';

const showCalls = () =>
  render(
    <MemoryRouter initialEntries={['/admin/config?tab=calls']}>
      <ConfigPage />
    </MemoryRouter>
  );

beforeEach(() => {
  setAiAgent.mockClear();
  getConfig.mockClear();
  byBucket = null;
});

describe("what Seri's card says", () => {
  it('on, with her key and automated calls on: the calls go to her', () => {
    expect(seriState(seri({ on: true }), true)).toEqual({ label: 'On', note: 'Its automated calls go to Seri.', canSwitchOn: true });
  });

  it('off: none of its leads is called - every call is hers (B54)', () => {
    expect(seriState(seri({ on: false }), true)).toEqual({
      label: 'Off',
      note: 'None of its leads is called while she is off.',
      canSwitchOn: true,
    });
  });

  it('no key: she cannot be switched on, and on without one calls nobody', () => {
    expect(seriState(seri({ keySet: false }), true)).toMatchObject({ canSwitchOn: false, note: 'OPENAI_API_KEY is not set on the server.' });
    expect(seriState(seri({ on: true, keySet: false }), true).note).toBe('On, but OPENAI_API_KEY is not set: none of its leads is called.');
  });

  it('robot calls off: no call goes to her either way', () => {
    expect(seriState(seri({ on: true }), false).note).toMatch(/Automated calls are off/);
  });

  it('a bucket with no knowledge pack: she cannot be switched on for it, and on, she takes none of its calls (B35)', () => {
    const weight = { bucket: { key: 'weightloss', name: 'Weight loss' }, packed: false };
    expect(seriState(seri(weight), true)).toEqual({ label: 'Off', note: 'Weight loss has no knowledge pack, so Seri cannot take its calls.', canSwitchOn: false });
    expect(seriState(seri({ ...weight, on: true }), true).note).toBe('On, but Weight loss has no knowledge pack: she takes none of its calls.');
  });
});

describe("Seri's switch on the Calls tab", () => {
  it('asks first, then switches her on and shows it', async () => {
    config = makeConfig(seri({ on: false }));
    showCalls();
    expect(isOn(await seriToggle())).toBe(false);
    fireEvent.click(await seriToggle());
    expect(screen.getByText('Switch Seri on?')).toBeTruthy();
    expect(setAiAgent).not.toHaveBeenCalled();
    expect(isOn(await seriToggle())).toBe(false);

    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Switch on')!);
    // The shown bucket's switch (B35).
    await waitFor(() => expect(setAiAgent).toHaveBeenCalledWith('antibiotics', true));
    await waitFor(async () => expect(isOn(await seriToggle())).toBe(true));
    expect(screen.getByText('Its automated calls go to Seri.')).toBeTruthy();
  });

  it('Cancel changes nothing', async () => {
    config = makeConfig(seri({ on: true }));
    showCalls();
    fireEvent.click(await seriToggle());
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setAiAgent).not.toHaveBeenCalled();
    expect(screen.queryByText('Switch Seri off?')).toBeNull();
    expect(isOn(await seriToggle())).toBe(true);
  });

  it('with no key, the toggle cannot be switched on', async () => {
    config = makeConfig(seri({ keySet: false }));
    showCalls();
    expect((await seriToggle()).disabled).toBe(true);
  });

  it('switching her off says its leads stop being called', async () => {
    config = makeConfig(seri({ on: true, bucket: { key: 'weightloss', name: 'Weight loss' } }));
    showCalls();
    fireEvent.click(await seriToggle());
    expect(screen.getByRole('dialog').textContent).toMatch(/None of the Weight loss leads is called until she is on again/);
  });
});

describe('the bucket picker (B31)', () => {
  const ANTIBIOTICS = { key: 'antibiotics', name: 'Antibiotics' };
  const HAIR = { key: 'haircare', name: 'Hair care' };
  const BOTH = [ANTIBIOTICS, HAIR];
  const line = (key: string, body: string) => ({ key, name: key, when: 'When', body, press: null, words: [] });
  const message = (key: string, body: string) => ({
    key, name: key, when: 'When', body, length: body.length, worstCaseLength: body.length, segments: 1, costsExtraSegment: false, personalised: false,
  });

  /** Antibiotics with its pack; hair care with none yet - as a new bucket. */
  function twoBuckets(): Record<string, AdminConfig> {
    const antibiotics = makeConfig(seri({}));
    const hair = makeConfig(seri({ bucket: HAIR, packed: false }));
    return {
      antibiotics: {
        ...antibiotics, buckets: BOTH, flow: { key: 'antibiotics', name: 'eDrugstore antibiotics' },
        messages: [message('missed_call', 'eDrugstore: Sorry we missed your call.')],
        scoring: { awards: [], questions: [], maxScore: 100 },
      },
      haircare: {
        ...hair, buckets: BOTH, flow: { key: 'haircare', name: 'Hair care offer' },
        messages: [message('missed_call', 'Hair care: Sorry we missed your call.')],
        scoring: { awards: [], questions: [], maxScore: 50 },
        callLines: { voice: 'Google.en-US-Chirp3-HD-Kore', lines: [line('voicemail', 'Hair care: please call us back.')] },
      },
    };
  }

  /** Where the page has put the address. */
  function Address() {
    const location = useLocation();
    return <output data-testid="address">{location.search}</output>;
  }
  const open = (address: string) =>
    render(
      <MemoryRouter initialEntries={[address]}>
        <ConfigPage />
        <Address />
      </MemoryRouter>
    );
  const titles = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

  it('one bucket: no picker, and no card names it - the page as it was', async () => {
    config = makeConfig(seri({}));
    open('/admin/config');
    await screen.findByText('Messages');
    expect(screen.queryByRole('combobox', { name: 'Bucket' })).toBeNull();
    expect(titles()).toEqual(['Messages', 'Texts', 'Settings']);
    expect(screen.queryByText('Every bucket')).toBeNull();
  });

  it('two: the picker shows the first, each card that is the bucket\'s names it, the shared ones say so', async () => {
    byBucket = twoBuckets();
    open('/admin/config');
    const picker = (await screen.findByRole('combobox', { name: 'Bucket' })) as HTMLSelectElement;
    expect(picker.value).toBe('antibiotics');
    expect(within(picker).getAllByRole('option').map((o) => o.textContent)).toEqual(['Antibiotics', 'Hair care']);
    expect(titles()).toEqual(['Messages · Antibiotics', 'Texts · Antibiotics', 'Settings']);
    expect(screen.getByText('Every bucket')).toBeTruthy();
    expect(screen.getByText('eDrugstore: Sorry we missed your call.')).toBeTruthy();
    expect(getConfig).toHaveBeenCalledWith(undefined);
  });

  it('picking another changes every card that is the bucket\'s, and keeps it in the address beside the tab', async () => {
    byBucket = twoBuckets();
    open('/admin/config?tab=scoring');
    fireEvent.change(await screen.findByRole('combobox', { name: 'Bucket' }), { target: { value: 'haircare' } });
    await screen.findByText('Scoring · Hair care');
    expect(getConfig).toHaveBeenLastCalledWith('haircare');
    expect(screen.getByTestId('address').textContent).toBe('?tab=scoring&bucket=haircare');
    expect(screen.getByText('50')).toBeTruthy();
    expect(screen.getByText('Score bands · every bucket')).toBeTruthy();

    fireEvent.click(screen.getByRole('radio', { name: 'Texts' }));
    await screen.findByText('Messages · Hair care');
    expect(screen.getByText('Hair care: Sorry we missed your call.')).toBeTruthy();
    expect(screen.getByTestId('address').textContent).toBe('?bucket=haircare');
  });

  it('on Calls: its own lines, and Seri\'s switch the picked bucket\'s', async () => {
    byBucket = twoBuckets();
    byBucket.haircare.aiAgent = { ...byBucket.haircare.aiAgent, packed: true };
    open('/admin/config?tab=calls&bucket=haircare');
    expect(await screen.findByText('Call lines · Hair care')).toBeTruthy();
    expect(screen.getByText("Said on its calls, outside Seri's words")).toBeTruthy();
    expect(screen.getByText('Hair care: please call us back.')).toBeTruthy();
    expect(screen.getByText('Seri · Hair care')).toBeTruthy();
    expect(screen.getByText('The automated call · every bucket')).toBeTruthy();

    fireEvent.click(await seriToggle());
    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Switch on')!);
    await waitFor(() => expect(setAiAgent).toHaveBeenCalledWith('haircare', true));
  });

  it('picking the first again gives the plain address', async () => {
    byBucket = twoBuckets();
    open('/admin/config?bucket=haircare');
    fireEvent.change(await screen.findByRole('combobox', { name: 'Bucket' }), { target: { value: 'antibiotics' } });
    await screen.findByText('Messages · Antibiotics');
    expect(screen.getByTestId('address').textContent).toBe('');
  });

  it('an old link to a bucket there is not: the first shown, and the address put right', async () => {
    byBucket = twoBuckets();
    open('/admin/config?tab=scoring&bucket=skincare');
    await screen.findByText('Scoring · Antibiotics');
    await waitFor(() => expect(screen.getByTestId('address').textContent).toBe('?tab=scoring'));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

