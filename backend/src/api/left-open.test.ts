/** Calls left open (review H4): ended from Twilio's own record, one look at a time. */
import * as logModule from '../lib/log';
import { closeFromTwilio, closeLeftOpen } from './left-open';

// What a call to us needs (E12) - none of it asked about for the robot's calls.
const incomingRings = jest.fn(async (_sid: string): Promise<{ to: string; status: string; durationSec: number }[] | null> => []);
const identityOf = (agentId: number) => `agent-${agentId}`;
const sendMissedCallText = jest.fn(async (_leadId: number) => true);
/** A call to us Seri could take: her result kept (F18) - the database decides which calls that is. */
const settleCallToUs = jest.fn(async (_callId: number) => undefined);
const incomingDeps = { incomingRings, identityOf, sendMissedCallText, settleCallToUs };

describe('a call ended from Twilio\'s record', () => {
  const finishCall = jest.fn(async () => undefined);
  const settleAutomatedCall = jest.fn(async () => undefined);
  beforeEach(() => {
    finishCall.mockClear();
    settleAutomatedCall.mockClear();
    incomingRings.mockClear();
  });

  it('over: ended as its own callback would have - its outcome and length, then its result', async () => {
    const close = closeFromTwilio({ callEnd: async () => ({ status: 'completed', durationSec: 95 }), finishCall, settleAutomatedCall, ...incomingDeps });
    expect(await close('CA1', 7)).toBe(true);
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA1', outcome: 'answered', durationSec: 95 });
    expect(settleAutomatedCall).toHaveBeenCalledWith(7);
    // Not a call to us: its rings are never asked about, nor Seri's result on one.
    expect(incomingRings).not.toHaveBeenCalled();
    expect(settleCallToUs).not.toHaveBeenCalled();
  });

  it('not answered: no talk time', async () => {
    const close = closeFromTwilio({ callEnd: async () => ({ status: 'no-answer', durationSec: 30 }), finishCall, settleAutomatedCall, ...incomingDeps });
    await close('CA2', 8);
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA2', outcome: 'no_answer', durationSec: 0 });
  });

  it("a list call closed late (C16): ended, then settled once - its result and its customer's try, one transaction in the database", async () => {
    const settle = jest.fn(async () => ({ tries: 1, notPlaced: 0, nextTryAt: new Date(), result: null }));
    const close = closeFromTwilio({ callEnd: async () => ({ status: 'no-answer', durationSec: 30 }), finishCall, settleAutomatedCall: settle, ...incomingDeps });
    expect(await close('CA4', 10)).toBe(true);
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA4', outcome: 'no_answer', durationSec: 0 });
    expect(settle.mock.calls).toEqual([[10]]);
    expect(finishCall.mock.invocationCallOrder[0]).toBeLessThan(settle.mock.invocationCallOrder[0]);
  });

  it('still going, or Twilio cannot say: left alone', async () => {
    const close = closeFromTwilio({ callEnd: async () => null, finishCall, settleAutomatedCall, ...incomingDeps });
    expect(await close('CA3', 9)).toBe(false);
    expect(finishCall).not.toHaveBeenCalled();
    expect(settleAutomatedCall).not.toHaveBeenCalled();
  });
});

describe('a call to us whose end never came, ended by who took it (E12)', () => {
  const finishCall = jest.fn(async (_o: { callSid: string; outcome: string; durationSec: number }): Promise<{ missedLeadId: number | null }> => ({ missedLeadId: null }));
  const settleAutomatedCall = jest.fn(async () => undefined);
  // Twilio's record of the caller's side: completed - our server picked up to play the notice.
  const callEnd = async () => ({ status: 'completed', durationSec: 4 });
  const close = () => closeFromTwilio({ callEnd, finishCall, settleAutomatedCall, ...incomingDeps });
  beforeEach(() => {
    finishCall.mockClear();
    settleAutomatedCall.mockClear();
    incomingRings.mockReset().mockResolvedValue([]);
    sendMissedCallText.mockClear();
    settleCallToUs.mockClear();
  });

  it('the caller hung up during the notice - nothing rang: missed, not answered, though Twilio says completed', async () => {
    expect(await close()('CA-NOTICE', 1975, { agentId: null })).toBe(true);
    expect(incomingRings).toHaveBeenCalledWith('CA-NOTICE');
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA-NOTICE', outcome: 'missed', durationSec: 0 });
    expect(settleAutomatedCall).not.toHaveBeenCalled();
  });

  it('a list customer missed: no text - they are no lead', async () => {
    await close()('CA-LIST', 2, { agentId: null });
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it("a lead's call missed: their missed-call text, as /incoming/after sends it", async () => {
    finishCall.mockResolvedValueOnce({ missedLeadId: 44 });
    await close()('CA-LEAD', 3, { agentId: 21 });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA-LEAD', outcome: 'missed', durationSec: 0 });
    expect(sendMissedCallText).toHaveBeenCalledWith(44);
  });

  it('taken: answered, the talk time of the taken ring - not the caller\'s side', async () => {
    incomingRings.mockResolvedValue([
      { to: 'client:agent-21', status: 'canceled', durationSec: 0 },
      { to: 'client:agent-22', status: 'completed', durationSec: 95 },
    ]);
    await close()('CA-TAKEN', 4, { agentId: 22 });
    expect(finishCall).toHaveBeenCalledWith({ callSid: 'CA-TAKEN', outcome: 'answered', durationSec: 95 });
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('its rings cannot be read: left for the next look', async () => {
    incomingRings.mockResolvedValue(null);
    expect(await close()('CA-UNKNOWN', 5, { agentId: null })).toBe(false);
    expect(finishCall).not.toHaveBeenCalled();
  });

  it('still going: left alone, its rings not asked about', async () => {
    const going = closeFromTwilio({ callEnd: async () => null, finishCall, settleAutomatedCall, ...incomingDeps });
    expect(await going('CA-GOING', 6, { agentId: 22 })).toBe(false);
    expect(incomingRings).not.toHaveBeenCalled();
  });

  it('every call to us closed: then asked to keep Seri\'s result - after its end, so it is a call no person took (F18)', async () => {
    await close()('CA-SERI', 8, { agentId: null });
    expect(settleCallToUs).toHaveBeenCalledWith(8);
    expect(finishCall.mock.invocationCallOrder[0]).toBeLessThan(settleCallToUs.mock.invocationCallOrder[0]);
    // One she could take sends no text: the database says so (`finishCall`, no missed lead).
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });

  it('already ended by its own report meanwhile: nothing sent again', async () => {
    finishCall.mockResolvedValueOnce({ missedLeadId: null });
    await close()('CA-ENDED', 7, { agentId: 21 });
    expect(sendMissedCallText).not.toHaveBeenCalled();
  });
});

describe('one look at the calls left open', () => {
  it('each asked about; one failing never stops the rest; each ended logged with its id alone', async () => {
    const logged: { level: string; event: string; fields: Record<string, unknown> }[] = [];
    const spies = (['warn', 'error'] as const).map((level) =>
      jest.spyOn(logModule.log, level).mockImplementation((event: string, fields?: Record<string, unknown>) => {
        logged.push({ level, event, fields: fields ?? {} });
      })
    );
    const closeIfOver = jest.fn(async (callSid: string) => {
      if (callSid === 'CA-broken') throw new Error('database down');
      return callSid !== 'CA-going';
    });
    const closed = await closeLeftOpen({
      callsLeftOpen: async () => [
        { callId: 1, callSid: 'CA-broken', direction: 'automated', agentId: null },
        { callId: 2, callSid: 'CA-over', direction: 'automated', agentId: null },
        { callId: 3, callSid: 'CA-going', direction: 'automated', agentId: null },
      ],
      closeIfOver,
    });
    for (const spy of spies) spy.mockRestore();
    expect(closed).toBe(1);
    expect(closeIfOver).toHaveBeenCalledTimes(3);
    expect(logged).toEqual([
      { level: 'error', event: 'call.close_late_failed', fields: { callId: 1, err: 'database down' } },
      { level: 'warn', event: 'call.closed_late', fields: { callId: 2 } },
    ]);
  });
});

describe('a call to us in the look (E12)', () => {
  it('is asked about with who took it; any other call without', async () => {
    const quiet = jest.spyOn(logModule.log, 'warn').mockImplementation(() => undefined);
    const closeIfOver = jest.fn(async () => true);
    await closeLeftOpen({
      callsLeftOpen: async () => [
        { callId: 1, callSid: 'CA-IN', direction: 'inbound', agentId: null },
        { callId: 2, callSid: 'CA-IN-TAKEN', direction: 'inbound', agentId: 22 },
        { callId: 3, callSid: 'CA-ROBOT', direction: 'automated', agentId: null },
      ],
      closeIfOver,
    });
    expect(closeIfOver.mock.calls).toEqual([
      ['CA-IN', 1, { agentId: null }],
      ['CA-IN-TAKEN', 2, { agentId: 22 }],
      ['CA-ROBOT', 3, undefined],
    ]);
    quiet.mockRestore();
  });
});
