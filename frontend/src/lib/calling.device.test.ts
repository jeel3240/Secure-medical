/**
 * Placing and receiving a call, against a stand-in for Twilio's SDK.
 *
 * Added 2026-10-01 after Accept failed on a real call: the function joining a
 * call's events to the screen had been left calling itself, and nothing ran
 * it - every other test stops at the pure state or mocks this file whole.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: unknown[]) => void;

class Emitter {
  private listeners = new Map<string, Listener[]>();
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  emit(event: string, ...args: unknown[]) {
    (this.listeners.get(event) ?? []).forEach((listener) => listener(...args));
  }
}

class FakeCall extends Emitter {
  customParameters = new Map([
    ['leadId', '7'],
    ['leadName', 'Priya Sharma'],
    ['leadPhone', '+15550100016'],
  ]);
  parameters = { From: '+15550100016' };
  accept = vi.fn();
  reject = vi.fn();
  disconnect = vi.fn();
  mute = vi.fn();
  sendDigits = vi.fn();
}

class FakeDevice extends Emitter {
  state = 'unregistered';
  isBusy = false;
  outgoing = new FakeCall();
  register = vi.fn(async () => {
    this.state = 'registered';
  });
  connect = vi.fn(async () => this.outgoing);
  audio = { incoming: vi.fn() };
  updateToken = vi.fn();
  destroy = vi.fn();
}

let device: FakeDevice;
vi.mock('@twilio/voice-sdk', () => ({
  Device: vi.fn(() => {
    device = new FakeDevice();
    return device;
  }),
}));
const postRingable = vi.fn(async (_available: boolean) => undefined);
vi.mock('../api/calls', () => ({
  getCallToken: vi.fn(async () => 'token'),
  postRingable: (available: boolean) => postRingable(available),
}));

const handlers = () => ({
  onRinging: vi.fn(),
  onAnswered: vi.fn(),
  onMuted: vi.fn(),
  onEnded: vi.fn(),
  onFailed: vi.fn(),
});

async function fresh() {
  // A new copy of the module, and so a new device, for each test.
  device = undefined as unknown as FakeDevice;
  vi.resetModules();
  return import('./calling');
}

beforeEach(() => {
  vi.useRealTimers();
  postRingable.mockReset().mockResolvedValue(undefined);
});

/** What the browser has told the server, in order. */
const said = () => postRingable.mock.calls.map(([available]) => available);

describe('calling a list customer (E11)', () => {
  it('sends their id alone - never a lead\'s, never a number', async () => {
    const { placeCall } = await fresh();
    await placeCall({ listCustomerId: 9 }, handlers());
    expect(device.connect).toHaveBeenCalledWith({ params: { listCustomerId: '9' } });
  });
});

describe('calling a lead', () => {
  it('reports ringing, answered, muted and the end, and gives working controls', async () => {
    const { placeCall } = await fresh();
    const on = handlers();
    const handle = await placeCall(7, on);
    expect(device.connect).toHaveBeenCalledWith({ params: { leadId: '7' } });

    device.outgoing.emit('ringing');
    device.outgoing.emit('accept');
    device.outgoing.emit('mute', true);
    expect(on.onRinging).toHaveBeenCalled();
    expect(on.onAnswered).toHaveBeenCalled();
    expect(on.onMuted).toHaveBeenCalledWith(true);

    handle.setMuted(false);
    handle.sendDigits('5');
    handle.hangUp();
    expect(device.outgoing.mute).toHaveBeenCalledWith(false);
    expect(device.outgoing.sendDigits).toHaveBeenCalledWith('5');
    expect(device.outgoing.disconnect).toHaveBeenCalled();

    device.outgoing.emit('disconnect');
    device.outgoing.emit('disconnect');
    expect(on.onEnded).toHaveBeenCalledTimes(1);
  });

  it('a call that breaks is reported in words, and the device is thrown away', async () => {
    const { placeCall } = await fresh();
    const on = handlers();
    await placeCall(7, on);
    const used = device;
    used.outgoing.emit('error', Object.assign(new Error('x'), { code: 31005 }));
    expect(on.onFailed).toHaveBeenCalledWith(expect.stringMatching(/did not connect/));
    await vi.waitFor(() => expect(used.destroy).toHaveBeenCalled());
  });
});

describe('a lead calling in', () => {
  async function ringing() {
    const { listenForCalls } = await fresh();
    const incoming = { onRing: vi.fn(), onRingOver: vi.fn() };
    const stop = listenForCalls(incoming);
    await vi.waitFor(() => expect(device?.register).toHaveBeenCalled());
    const call = new FakeCall();
    device.emit('incoming', call);
    const ring = incoming.onRing.mock.calls[0][0];
    return { incoming, stop, call, ring, used: device };
  }

  it('registers the browser, and says who is calling', async () => {
    const { ring, stop } = await ringing();
    expect(ring.lead).toEqual({ id: 7, name: 'Priya Sharma', phone: '+15550100016' });
    // The ring is the app's own, so Twilio's is switched off - never two at once.
    expect(device.audio.incoming).toHaveBeenCalledWith(false);
    stop();
  });

  it('answer: picks up, and from there it is an ordinary call', async () => {
    const { ring, call, incoming, stop } = await ringing();
    const on = handlers();
    const handle = ring.answer(on);
    expect(call.accept).toHaveBeenCalled();

    call.emit('accept');
    expect(on.onAnswered).toHaveBeenCalled();
    handle.hangUp();
    expect(call.disconnect).toHaveBeenCalled();
    call.emit('disconnect');
    expect(on.onEnded).toHaveBeenCalledTimes(1);
    expect(incoming.onRingOver).not.toHaveBeenCalled();
    stop();
  });

  it('not answered: the ring ending is reported, once, as over', async () => {
    const { ring, call, incoming, stop } = await ringing();
    call.emit('cancel');
    expect(incoming.onRingOver).toHaveBeenCalledWith(ring);
    stop();
  });

  it('a ring the connection dropped, or an error ended, is over too - never left ringing until Decline (review M29)', async () => {
    for (const event of ['disconnect', 'error']) {
      const { ring, call, incoming, stop } = await ringing();
      call.emit(event);
      expect(incoming.onRingOver).toHaveBeenCalledWith(ring);
      call.emit('cancel');
      expect(incoming.onRingOver).toHaveBeenCalledTimes(1);
      stop();
    }
  });

  it('a ring no event ever ends is cleared after the longest any ring lasts (review M29)', async () => {
    vi.useFakeTimers();
    const { ring, incoming, stop } = await ringing();
    const { RING_SAFETY_MS } = await import('./calling');
    await vi.advanceTimersByTimeAsync(RING_SAFETY_MS - 1);
    expect(incoming.onRingOver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(incoming.onRingOver).toHaveBeenCalledWith(ring);
    stop();
  });

  it('answered, the safety never ends it: the call reports its own end', async () => {
    vi.useFakeTimers();
    const { ring, incoming, stop } = await ringing();
    ring.answer(handlers());
    const { RING_SAFETY_MS } = await import('./calling');
    await vi.advanceTimersByTimeAsync(RING_SAFETY_MS);
    expect(incoming.onRingOver).not.toHaveBeenCalled();
    stop();
  });

  it('decline: rejects the call, and is not reported as a ring that ran out', async () => {
    const { ring, call, incoming, stop } = await ringing();
    ring.decline();
    expect(call.reject).toHaveBeenCalled();
    call.emit('cancel');
    expect(incoming.onRingOver).not.toHaveBeenCalled();
    stop();
  });

  it('says how it was rung - alone by default; a group, and a transfer with its question, when the server says so (T11)', async () => {
    const { ring, incoming, stop } = await ringing();
    expect(ring.kind).toEqual({ group: false, transfer: null });

    const transfer = new FakeCall();
    transfer.customParameters.set('ring', 'group');
    transfer.customParameters.set('reason', 'transfer');
    transfer.customParameters.set('step', 'Offer');
    device.emit('incoming', transfer);
    expect(incoming.onRing.mock.calls[1][0].kind).toEqual({ group: true, transfer: { step: 'Offer' } });
    stop();
  });

  it('stopping - signing out - destroys the device, so the browser cannot ring', async () => {
    const { stop, used } = await ringing();
    stop();
    await vi.waitFor(() => expect(used.destroy).toHaveBeenCalled());
  });
});

describe('telling the server whether this browser can take a call', () => {
  const listening = async () => {
    const calling = await fresh();
    // The same copy calling.ts uses, so marking busy here is seen there.
    const presence = await import('./presence');
    const stop = calling.listenForCalls({ onRing: vi.fn(), onRingOver: vi.fn() });
    return { stop, presence };
  };

  it('available, once Twilio has registered it', async () => {
    const { stop } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    expect(device.state).toBe('registered');
    stop();
  });

  it('not available, at once, when a call or a ring starts - and available again, at once, when it is done', async () => {
    const { stop, presence } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    presence.setBusy('lead-call', true);
    await vi.waitFor(() => expect(said()).toEqual([true, false]));
    presence.setBusy('lead-call', false);
    await vi.waitFor(() => expect(said()).toEqual([true, false, true]));
    stop();
  });

  it('not available while Twilio cannot be reached - said, not left unsaid for the server to time out', async () => {
    const { Device } = await import('@twilio/voice-sdk');
    vi.mocked(Device).mockImplementationOnce((() => {
      device = new FakeDevice();
      device.register = vi.fn(async (): Promise<void> => {
        throw new Error('registration failed');
      });
      return device;
    }) as never);
    const { stop } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([false]));
    expect(device.register).toHaveBeenCalled();
    stop();
  });

  it('a registration lapsing during a call: the device is left alone - never destroyed with the call on it (review H7)', async () => {
    vi.useFakeTimers();
    const { stop } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    device.isBusy = true;
    device.state = 'unregistered';
    device.register = vi.fn(async (): Promise<void> => {
      throw new Error('token expired');
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(device.register).not.toHaveBeenCalled();
    expect(device.destroy).not.toHaveBeenCalled();
    // The call over: registered again at the next check.
    device.isBusy = false;
    device.register = vi.fn(async () => {
      device.state = 'registered';
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(device.register).toHaveBeenCalled();
    expect(device.destroy).not.toHaveBeenCalled();
    stop();
  });

  it('says it again every half minute, as it checks the registration', async () => {
    vi.useFakeTimers();
    const { stop } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(said()).toEqual([true, true]));
    stop();
  });

  it('in order: an older "available" never reaches the server after a newer "busy"', async () => {
    let answer: () => void = () => undefined;
    postRingable.mockImplementationOnce(() => new Promise<undefined>((resolve) => (answer = () => resolve(undefined))));
    const { stop, presence } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));

    // The first is still on its way: the busy waits for it.
    presence.setBusy('incoming-call', true);
    await Promise.resolve();
    expect(said()).toEqual([true]);
    answer();
    await vi.waitFor(() => expect(said()).toEqual([true, false]));
    stop();
  });

  it('the answer carries the switch: turned off for a missed transfer, the signed-in user says so (T15c)', async () => {
    postRingable.mockResolvedValue({ takingCalls: false, takingCallsWhy: 'missed_transfer' } as never);
    const calling = await fresh();
    // The same copy calling.ts reads and writes.
    const { useAuth } = await import('../auth/store');
    useAuth.setState({
      status: 'authenticated',
      user: {
        id: 21,
        email: 'maya@example.com',
        name: 'Maya Chen',
        role: 'agent',
        isActive: true,
        mustChangePassword: false,
        lastLoginAt: null,
        createdAt: '2026-09-01T00:00:00.000Z',
        takingCalls: true,
        takingCallsWhy: 'by_hand',
      },
    });
    const stop = calling.listenForCalls({ onRing: vi.fn(), onRingOver: vi.fn() });
    await vi.waitFor(() =>
      expect(useAuth.getState().user).toMatchObject({ takingCalls: false, takingCallsWhy: 'missed_transfer' })
    );
    stop();
  });

  it('a failed report is left for the next check - nothing breaks', async () => {
    postRingable.mockRejectedValueOnce(new Error('offline'));
    const { stop, presence } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    presence.setBusy('lead-call', true);
    await vi.waitFor(() => expect(said()).toEqual([true, false]));
    stop();
  });

  it('stopping - signing out - says nothing more: the sign-out cleared it on the server, and a word now would be refused', async () => {
    const { stop, presence } = await listening();
    await vi.waitFor(() => expect(said()).toEqual([true]));
    stop();
    presence.setBusy('lead-call', true);
    presence.setBusy('lead-call', false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(said()).toEqual([true]);
  });
});
