/**
 * Admin > Configuration's bucket picker (B31): hidden with one bucket; with more,
 * picking one changes every card that is the bucket's, its Calls switch with them
 * - the one switch for Seri's calls since B58, which removed her own card. The
 * texts and calls switches themselves are ConfigSwitches.test.tsx's.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminConfig } from '../../api/admin';

/** Each bucket's configuration, by key; null: every request gets the first. */
let byBucket: Record<string, AdminConfig> | null = null;
const setBucketCalls = vi.fn(async (_bucketKey: string, on: boolean) => ({ on, changed: true }));
/** The server's refusal of a bucket that is not one. */
const invalidBucket = () =>
  new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 400,
    data: { error: 'invalid_bucket', message: 'Bucket must be one of: antibiotics, haircare.' },
  } as AxiosResponse);
let config: AdminConfig;
const getConfig = vi.fn(async (bucket?: string): Promise<AdminConfig> => {
  if (!byBucket) return config;
  if (bucket === undefined) return Object.values(byBucket)[0];
  if (!byBucket[bucket]) throw invalidBucket();
  return byBucket[bucket];
});
vi.mock('../../api/admin', () => ({
  getConfig: (bucket?: string) => getConfig(bucket),
  setBucketTexts: vi.fn(),
  setBucketCalls: (bucketKey: string, on: boolean) => setBucketCalls(bucketKey, on),
}));

const { ConfigPage } = await import('./ConfigPage');

/** A bucket's configuration - its calls off, Seri's key set, a pack unless said. */
function makeConfig(bucket: AdminConfig['bucket'], packed = true): AdminConfig {
  return {
    bucket,
    buckets: [bucket],
    messages: [],
    scoring: { awards: [], questions: [], maxScore: 0 },
    flow: null,
    tiers: [],
    settings: { expiryDays: 7, maxInvalidBeforeReview: 1, segmentLimit: 160 },
    longestFirstName: 'there',
    longestNameIsFallback: true,
    callLines: { voice: 'Google.en-US-Chirp3-HD-Kore', lines: [] },
    callSettings: {
      on: true,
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
    texts: { on: true, group: 'Antibiotics', groupMissing: false, sending: true },
    calls: { on: false, keySet: true, packed },
  };
}

/** A card by its title. */
const card = async (title: string) => (await screen.findByRole('heading', { name: title })).closest('section') as HTMLElement;

beforeEach(() => {
  getConfig.mockClear();
  setBucketCalls.mockClear();
  byBucket = null;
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
    const antibiotics = makeConfig(ANTIBIOTICS);
    const hair = makeConfig(HAIR, false);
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
    config = makeConfig(ANTIBIOTICS);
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

  it('on Calls: its own lines, and its calls switch - Seri\'s too - the picked bucket\'s; no card of hers', async () => {
    byBucket = twoBuckets();
    byBucket.haircare.calls = { ...byBucket.haircare.calls, packed: true };
    open('/admin/config?tab=calls&bucket=haircare');
    expect(await screen.findByText('Call lines · Hair care')).toBeTruthy();
    expect(screen.getByText("Said on its calls, outside Seri's words")).toBeTruthy();
    expect(screen.getByText('Hair care: please call us back.')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Call lines · Hair care', 'Calls · Hair care', 'Call settings']);
    expect(screen.getByText('The automated call · every bucket')).toBeTruthy();

    fireEvent.click(within(await card('Calls · Hair care')).getByRole('switch', { name: 'Calls' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Switch on')!);
    await waitFor(() => expect(setBucketCalls).toHaveBeenCalledWith('haircare', true));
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

