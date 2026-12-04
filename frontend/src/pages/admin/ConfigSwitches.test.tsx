/**
 * A bucket's texts and calls switches on Admin > Configuration - B32: what each
 * card says in each state, and that its button asks first, then switches the
 * shown bucket's and shows the new state; Cancel changes nothing; on is not
 * offered where it could do nothing, and a refusal from the server shows in the
 * dialog. Seri's card beside them is ConfigSeri.test.tsx's.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AxiosError, type AxiosResponse } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminConfig } from '../../api/admin';

let config: AdminConfig;
const setBucketTexts = vi.fn(async (_bucketKey: string, on: boolean) => {
  config = { ...config, texts: { ...config.texts, on } };
  return { on, changed: true };
});
const setBucketCalls = vi.fn(async (_bucketKey: string, on: boolean) => {
  config = { ...config, calls: { on } };
  return { on, changed: true };
});
vi.mock('../../api/admin', () => ({
  getConfig: async () => config,
  setAiAgent: vi.fn(),
  setBucketTexts: (bucketKey: string, on: boolean) => setBucketTexts(bucketKey, on),
  setBucketCalls: (bucketKey: string, on: boolean) => setBucketCalls(bucketKey, on),
}));

const { ConfigPage, callsState, textsState } = await import('./ConfigPage');

const ANTIBIOTICS = { key: 'antibiotics', name: 'Antibiotics' };

/** Its texts: on, its group set, this server sending - as production has antibiotics. */
const texts = (over: Partial<AdminConfig['texts']> = {}): AdminConfig['texts'] => ({
  on: true,
  group: 'Antibiotics',
  groupMissing: false,
  sending: true,
  ...over,
});

/** Seri for it: on, her key set, its pack there. */
const seri = (over: Partial<AdminConfig['aiAgent']> = {}): AdminConfig['aiAgent'] => ({
  bucket: ANTIBIOTICS,
  on: true,
  keySet: true,
  packed: true,
  ...over,
});

function makeConfig(over: Partial<AdminConfig> = {}): AdminConfig {
  return {
    bucket: ANTIBIOTICS,
    buckets: [ANTIBIOTICS],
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
    aiAgent: seri(),
    texts: texts(),
    calls: { on: true },
    ...over,
  };
}

const show = (tab: 'texts' | 'calls') =>
  render(
    <MemoryRouter initialEntries={[tab === 'texts' ? '/admin/config' : '/admin/config?tab=calls']}>
      <ConfigPage />
    </MemoryRouter>
  );

/** A card by its title - "Texts", "Calls", "Texts · Hair care". */
const card = async (title: string) => (await screen.findByRole('heading', { name: title })).closest('section') as HTMLElement;

/** The dialog's own confirm button, beside Cancel. */
const confirmIn = (label: string) =>
  Array.from(screen.getByRole('dialog').querySelectorAll('button')).find((b) => b.textContent === label)!;

beforeEach(() => {
  setBucketTexts.mockClear();
  setBucketCalls.mockClear();
});

describe("what the Texts card says (B32)", () => {
  it('on: new people in its group are taken in and texted', () => {
    expect(textsState(texts())).toEqual({ label: 'On', note: 'New people in Antibiotics are taken in and texted.', canSwitchOn: true });
  });

  it('off: nobody new is taken in, they wait in its group', () => {
    expect(textsState(texts({ on: false }))).toEqual({
      label: 'Off',
      note: 'Nobody new is taken in: people wait in Antibiotics.',
      canSwitchOn: true,
    });
  });

  it('no group yet: on is not offered - there is nobody to read - and on without one reads nobody', () => {
    expect(textsState(texts({ on: false, group: null }))).toEqual({ label: 'Off', note: 'Its EZ Texting group is not set yet.', canSwitchOn: false });
    expect(textsState(texts({ group: null })).note).toBe('On, but its EZ Texting group is not set: nobody is read.');
  });

  it('its group missing on the account: nobody read until it is back - on still offered', () => {
    expect(textsState(texts({ groupMissing: true }))).toEqual({
      label: 'On',
      note: 'Antibiotics is missing on EZ Texting: nobody is read until it is back.',
      canSwitchOn: true,
    });
  });

  it('sending off on the server: no text goes out either way', () => {
    expect(textsState(texts({ sending: false })).note).toBe('Sending is off on this server: no text goes out either way.');
  });
});

describe("what the Calls card says (B32)", () => {
  it('on, with Seri on for it: its leads are called, by her', () => {
    expect(callsState({ on: true }, seri(), true)).toEqual({ label: 'On', note: 'Its leads are called, by Seri.', canSwitchOn: true });
  });

  it('off: none of its leads is called', () => {
    expect(callsState({ on: false }, seri(), true)).toEqual({ label: 'Off', note: 'None of its leads is called.', canSwitchOn: true });
  });

  it('on, with Seri off or without her key: none is called - every call is hers (B54)', () => {
    const off = 'On, but Seri is off for it: none of its leads is called.';
    expect(callsState({ on: true }, seri({ on: false }), true).note).toBe(off);
    expect(callsState({ on: true }, seri({ keySet: false }), true).note).toBe(off);
  });

  it('a bucket with no knowledge pack: on is not offered, and on calls nobody', () => {
    const weight = { bucket: { key: 'weightloss', name: 'Weight loss' }, packed: false, on: false };
    expect(callsState({ on: false }, seri(weight), true)).toEqual({
      label: 'Off',
      note: 'Weight loss has no knowledge pack, so none of its leads can be called.',
      canSwitchOn: false,
    });
    expect(callsState({ on: true }, seri(weight), true).note).toBe('On, but Weight loss has no knowledge pack: none of its leads is called.');
  });

  it('automated calls off: nobody is called either way', () => {
    expect(callsState({ on: true }, seri(), false)).toMatchObject({ note: 'Automated calls are off: nobody is called either way.', canSwitchOn: true });
  });
});

describe('the Texts card on the Texts tab (B32)', () => {
  it('names its group, asks first, then switches the bucket\'s texts on and shows it', async () => {
    config = makeConfig({ texts: texts({ on: false }) });
    show('texts');
    const texting = await card('Texts');
    expect(within(texting).getByText('EZ Texting group: Antibiotics')).toBeTruthy();
    fireEvent.click(within(texting).getByRole('button', { name: 'Switch on' }));
    expect(screen.getByText('Switch texts on?')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/Everyone waiting in Antibiotics is taken in and sent the first question/);
    expect(setBucketTexts).not.toHaveBeenCalled();

    fireEvent.click(confirmIn('Switch on'));
    await waitFor(() => expect(setBucketTexts).toHaveBeenCalledWith('antibiotics', true));
    await waitFor(async () => within(await card('Texts')).getByRole('button', { name: 'Switch off' }));
    expect(screen.getByText('New people in Antibiotics are taken in and texted.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('switching off says nobody new is taken in, and a conversation going goes on; Cancel changes nothing', async () => {
    config = makeConfig();
    show('texts');
    fireEvent.click(within(await card('Texts')).getByRole('button', { name: 'Switch off' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/Nobody new is taken into Antibiotics or texted until texts are on again.*A conversation already going goes on/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setBucketTexts).not.toHaveBeenCalled();
    expect(screen.queryByText('Switch texts off?')).toBeNull();
  });

  it('no group: Switch on cannot be pressed', async () => {
    config = makeConfig({ texts: texts({ on: false, group: null }) });
    show('texts');
    const texting = await card('Texts');
    expect(within(texting).getByText('No EZ Texting group yet')).toBeTruthy();
    expect((within(texting).getByRole('button', { name: 'Switch on' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a refusal from the server shows in the dialog, which stays open, and nothing changes', async () => {
    config = makeConfig({ texts: texts({ on: false }) });
    setBucketTexts.mockRejectedValueOnce(
      new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 409,
        data: { error: 'no_group', message: 'Antibiotics has no EZ Texting group yet, so there is nobody to text.' },
      } as AxiosResponse)
    );
    show('texts');
    fireEvent.click(within(await card('Texts')).getByRole('button', { name: 'Switch on' }));
    fireEvent.click(confirmIn('Switch on'));
    expect(await within(screen.getByRole('dialog')).findByText('Antibiotics has no EZ Texting group yet, so there is nobody to text.')).toBeTruthy();
    expect(within(await card('Texts')).getByText('Off')).toBeTruthy();
  });
});

describe('the Calls card on the Calls tab (B32)', () => {
  it('beside Seri\'s, above the settings every bucket shares - now "Call settings"', async () => {
    config = makeConfig();
    show('calls');
    await card('Calls');
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(['Call lines', 'Calls', 'Seri', 'Call settings']);
  });

  it('asks first, then switches the bucket\'s calls off and shows it', async () => {
    config = makeConfig();
    show('calls');
    fireEvent.click(within(await card('Calls')).getByRole('button', { name: 'Switch off' }));
    expect(screen.getByText('Switch calls off?')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/None of the Antibiotics leads is called until calls are on again. A call already going finishes./);
    fireEvent.click(confirmIn('Switch off'));
    await waitFor(() => expect(setBucketCalls).toHaveBeenCalledWith('antibiotics', false));
    await waitFor(async () => within(await card('Calls')).getByRole('button', { name: 'Switch on' }));
    expect(screen.getByText('None of its leads is called.')).toBeTruthy();
  });

  it('switching on says those already waiting come after every bucket\'s new leads', async () => {
    config = makeConfig({ calls: { on: false } });
    show('calls');
    fireEvent.click(within(await card('Calls')).getByRole('button', { name: 'Switch on' }));
    expect(screen.getByRole('dialog').textContent).toMatch(/Antibiotics leads are called again - those already waiting after every bucket's new leads./);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setBucketCalls).not.toHaveBeenCalled();
  });

  it('no knowledge pack: Switch on cannot be pressed', async () => {
    config = makeConfig({ calls: { on: false }, aiAgent: seri({ on: false, packed: false }) });
    show('calls');
    expect((within(await card('Calls')).getByRole('button', { name: 'Switch on' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('with more than one bucket, the cards name the shown one and switch its own', async () => {
    const HAIR = { key: 'haircare', name: 'Hair care' };
    config = makeConfig({
      bucket: HAIR,
      buckets: [ANTIBIOTICS, HAIR],
      aiAgent: seri({ bucket: HAIR, on: false }),
      texts: texts({ on: false, group: 'Hair care' }),
      calls: { on: false },
    });
    show('calls');
    fireEvent.click(within(await card('Calls · Hair care')).getByRole('button', { name: 'Switch on' }));
    fireEvent.click(confirmIn('Switch on'));
    await waitFor(() => expect(setBucketCalls).toHaveBeenCalledWith('haircare', true));
    expect(within(await card('Calls · Hair care')).getByText('On, but Seri is off for it: none of its leads is called.')).toBeTruthy();
  });
});
