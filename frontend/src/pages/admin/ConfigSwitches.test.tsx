/**
 * A bucket's texts and calls switches on Admin > Configuration - B32: what each
 * card says in each state, and that its toggle (B57) asks first, flips only once
 * the shown bucket's switch is saved, and shows the new state; Cancel changes
 * nothing; it cannot be switched on where that could do nothing, and a refusal
 * from the server shows in the dialog. Seri's card beside them is
 * ConfigSeri.test.tsx's.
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
  config = { ...config, calls: { ...config.calls, on } };
  return { on, changed: true };
});
vi.mock('../../api/admin', () => ({
  getConfig: async () => config,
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

/** Its calls - Seri's, one switch since B58: on, her key set, its pack there. */
const calls = (over: Partial<AdminConfig['calls']> = {}): AdminConfig['calls'] => ({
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
    texts: texts(),
    calls: calls(),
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

/** A card's on/off toggle, by its row's name - "Texts", "Calls" (B57). */
const toggleIn = (section: HTMLElement, row: string) => within(section).getByRole('switch', { name: row }) as HTMLButtonElement;
const isOn = (toggle: HTMLElement) => toggle.getAttribute('aria-checked') === 'true';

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

describe("what the Calls card says (B32, B58)", () => {
  it('on, with her key and its pack: its leads are called, by Seri', () => {
    expect(callsState(calls(), 'Antibiotics', true)).toEqual({ label: 'On', note: 'Its leads are called, by Seri.', canSwitchOn: true });
  });

  it('off: none of its leads is called', () => {
    expect(callsState(calls({ on: false }), 'Antibiotics', true)).toEqual({ label: 'Off', note: 'None of its leads is called. Seri still answers calls to us and calls back whoever hung up on her.', canSwitchOn: true });
  });

  it('no key on the server: it cannot be switched on, and on calls nobody - every call is hers (B54)', () => {
    expect(callsState(calls({ on: false, keySet: false }), 'Antibiotics', true)).toEqual({
      label: 'Off',
      note: 'OPENAI_API_KEY is not set on the server, so Seri cannot take its calls.',
      canSwitchOn: false,
    });
    expect(callsState(calls({ keySet: false }), 'Antibiotics', true).note).toBe('On, but OPENAI_API_KEY is not set: none of its leads is called.');
  });

  it('a bucket with no knowledge pack: it cannot be switched on, and on calls nobody', () => {
    expect(callsState(calls({ on: false, packed: false }), 'Weight loss', true)).toEqual({
      label: 'Off',
      note: 'Weight loss has no knowledge pack, so Seri cannot take its calls.',
      canSwitchOn: false,
    });
    expect(callsState(calls({ packed: false }), 'Weight loss', true).note).toBe('On, but Weight loss has no knowledge pack: none of its leads is called.');
  });

  it('no key and no pack: the key is said first, as the server refuses it', () => {
    expect(callsState(calls({ on: false, keySet: false, packed: false }), 'Weight loss', true).note).toBe('OPENAI_API_KEY is not set on the server, so Seri cannot take its calls.');
  });

  it('automated calls off: nobody is called either way', () => {
    expect(callsState(calls(), 'Antibiotics', false)).toMatchObject({ note: 'Automated calls are off: nobody is called either way.', canSwitchOn: true });
  });
});

describe('the Texts card on the Texts tab (B32)', () => {
  it('names its group, asks first, then switches the bucket\'s texts on and shows it', async () => {
    config = makeConfig({ texts: texts({ on: false }) });
    show('texts');
    const texting = await card('Texts');
    expect(within(texting).getByText('EZ Texting group: Antibiotics')).toBeTruthy();
    expect(isOn(toggleIn(texting, 'Texts'))).toBe(false);
    fireEvent.click(toggleIn(texting, 'Texts'));
    expect(screen.getByText('Switch texts on?')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/Everyone waiting in Antibiotics is taken in and sent the first question/);
    expect(setBucketTexts).not.toHaveBeenCalled();
    // Asked, not switched: the toggle flips only once the server has it.
    expect(isOn(toggleIn(texting, 'Texts'))).toBe(false);

    fireEvent.click(confirmIn('Switch on'));
    await waitFor(() => expect(setBucketTexts).toHaveBeenCalledWith('antibiotics', true));
    await waitFor(async () => expect(isOn(toggleIn(await card('Texts'), 'Texts'))).toBe(true));
    expect(screen.getByText('New people in Antibiotics are taken in and texted.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('switching off says nobody new is taken in, and a conversation going goes on; Cancel changes nothing', async () => {
    config = makeConfig();
    show('texts');
    fireEvent.click(toggleIn(await card('Texts'), 'Texts'));
    expect(screen.getByRole('dialog').textContent).toMatch(/Nobody new is taken into Antibiotics or texted until texts are on again.*A conversation already going goes on/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setBucketTexts).not.toHaveBeenCalled();
    expect(screen.queryByText('Switch texts off?')).toBeNull();
    expect(isOn(toggleIn(await card('Texts'), 'Texts'))).toBe(true);
  });

  it('no group: the toggle cannot be switched on', async () => {
    config = makeConfig({ texts: texts({ on: false, group: null }) });
    show('texts');
    const texting = await card('Texts');
    expect(within(texting).getByText('No EZ Texting group yet')).toBeTruthy();
    expect(toggleIn(texting, 'Texts').disabled).toBe(true);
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
    fireEvent.click(toggleIn(await card('Texts'), 'Texts'));
    fireEvent.click(confirmIn('Switch on'));
    expect(await within(screen.getByRole('dialog')).findByText('Antibiotics has no EZ Texting group yet, so there is nobody to text.')).toBeTruthy();
    expect(isOn(toggleIn(await card('Texts'), 'Texts'))).toBe(false);
  });
});

describe('the Calls card on the Calls tab (B32)', () => {
  it('the one switch for the bucket\'s calls - no card of Seri\'s since B58 - above the settings every bucket shares', async () => {
    config = makeConfig();
    show('calls');
    await card('Calls');
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    // No card of Seri's: the Calls switch is hers too since B58.
    expect(titles).toEqual(['Call lines', 'Calls', 'Call settings']);
  });

  it('asks first, then switches the bucket\'s calls off and shows it', async () => {
    config = makeConfig();
    show('calls');
    fireEvent.click(toggleIn(await card('Calls'), 'Calls'));
    expect(screen.getByText('Switch calls off?')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toMatch(/None of the Antibiotics leads is called until calls are on again. A call already going finishes. Seri still answers calls to us and calls back whoever hung up on her./);
    fireEvent.click(confirmIn('Switch off'));
    await waitFor(() => expect(setBucketCalls).toHaveBeenCalledWith('antibiotics', false));
    await waitFor(async () => expect(isOn(toggleIn(await card('Calls'), 'Calls'))).toBe(false));
    expect(screen.getByText('None of its leads is called. Seri still answers calls to us and calls back whoever hung up on her.')).toBeTruthy();
  });

  it('switching on says those already waiting come after every bucket\'s new leads', async () => {
    config = makeConfig({ calls: calls({ on: false }) });
    show('calls');
    fireEvent.click(toggleIn(await card('Calls'), 'Calls'));
    expect(screen.getByRole('dialog').textContent).toMatch(/Antibiotics leads are called again - those already waiting after every bucket's new leads./);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(setBucketCalls).not.toHaveBeenCalled();
  });

  it('no knowledge pack: the toggle cannot be switched on', async () => {
    config = makeConfig({ calls: calls({ on: false, packed: false }) });
    show('calls');
    expect(toggleIn(await card('Calls'), 'Calls').disabled).toBe(true);
  });

  it('no key on the server: the toggle cannot be switched on, and the card says why', async () => {
    config = makeConfig({ calls: calls({ on: false, keySet: false }) });
    show('calls');
    const calling = await card('Calls');
    expect(toggleIn(calling, 'Calls').disabled).toBe(true);
    expect(within(calling).getByText('OPENAI_API_KEY is not set on the server, so Seri cannot take its calls.')).toBeTruthy();
  });

  it('on with no key - taken off the server since: it can always be switched off', async () => {
    config = makeConfig({ calls: calls({ keySet: false }) });
    show('calls');
    expect(toggleIn(await card('Calls'), 'Calls').disabled).toBe(false);
  });

  it('with more than one bucket, the cards name the shown one and switch its own', async () => {
    const HAIR = { key: 'haircare', name: 'Hair care' };
    config = makeConfig({
      bucket: HAIR,
      buckets: [ANTIBIOTICS, HAIR],
      texts: texts({ on: false, group: 'Hair care' }),
      calls: calls({ on: false }),
    });
    show('calls');
    fireEvent.click(toggleIn(await card('Calls · Hair care'), 'Calls'));
    fireEvent.click(confirmIn('Switch on'));
    await waitFor(() => expect(setBucketCalls).toHaveBeenCalledWith('haircare', true));
    expect(within(await card('Calls · Hair care')).getByText('Its leads are called, by Seri.')).toBeTruthy();
  });
});
