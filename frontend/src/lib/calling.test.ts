import { describe, expect, it } from 'vitest';
import { describeCallError, incomingLead, ringKind } from './calling';

const twilioError = (code: number) => Object.assign(new Error('twilio'), { code });
const named = (name: string) => Object.assign(new Error(name), { name });
const apiError = (status: number, error: string) => ({
  isAxiosError: true,
  response: { status, data: { error, message: 'from the API' } },
});

describe('a call that could not be placed, in words an agent can act on', () => {
  it.each([
    ['the microphone was refused (Twilio)', twilioError(31401), /Allow microphone access/],
    ['the microphone was refused (browser)', named('NotAllowedError'), /Allow microphone access/],
    ['there is no microphone', twilioError(31402), /No microphone was found/],
    ['the calling session expired', twilioError(20104), /session expired/],
    ['the number cannot be reached, or the line dropped', twilioError(31005), /did not connect.*may not be reachable/],
    ['the calling service cannot be reached', twilioError(31009), /Check your internet/],
    ['calling is off on the server', apiError(503, 'calling_off'), /not set up/],
    ['the agent is signed out', apiError(401, 'unauthorized'), /Sign in again/],
  ])('%s', (_, err, words) => {
    expect(describeCallError(err)).toMatch(words);
  });

  it('anything else is a plain "try again", never a code', () => {
    expect(describeCallError(twilioError(99999))).toBe('The call could not be placed. Try again.');
    expect(describeCallError(undefined)).toBe('The call could not be placed. Try again.');
  });
});

describe('who is calling, from what the server attached to the call', () => {
  it('the lead, by id, name and number', () => {
    const params = new Map([
      ['leadId', '7'],
      ['leadName', 'Priya Sharma'],
      ['leadPhone', '+15550100016'],
    ]);
    expect(incomingLead(params, '+15550100016')).toEqual({ id: 7, name: 'Priya Sharma', phone: '+15550100016' });
  });

  it("a list customer's 1 (reason=list, C23): their id, first name, list and the call's id - no lead, no number", () => {
    const params = new Map([
      ['listCustomerId', '9'],
      ['customerName', ' Cleo '],
      ['listName', 'December customers'],
      ['callId', '42'],
      ['ring', 'group'],
      ['reason', 'list'],
    ]);
    expect(incomingLead(params, '+14805308582')).toEqual({
      id: 0,
      name: 'Cleo',
      phone: '',
      list: { customerId: 9, listName: 'December customers', callId: 42 },
    });
    expect(ringKind(params)).toEqual({ group: true, transfer: null });
  });

  it('a list customer calling back (E09): the same, marked as a call back', () => {
    const params = new Map([
      ['listCustomerId', '9'],
      ['customerName', 'Cleo'],
      ['listName', 'December customers'],
      ['callId', '42'],
      ['ring', 'group'],
      ['reason', 'list'],
      ['callBack', '1'],
    ]);
    expect(incomingLead(params, '+14805308582').list).toEqual({ customerId: 9, listName: 'December customers', callId: 42, callBack: true });
    expect(ringKind(params)).toEqual({ group: true, transfer: null });
  });

  it('a list ring with no call id: none; with no customer id, or not reason=list, read as a lead\'s', () => {
    const list = new Map([
      ['listCustomerId', '9'],
      ['reason', 'list'],
    ]);
    expect(incomingLead(list, undefined).list).toEqual({ customerId: 9, listName: '', callId: null });
    expect(incomingLead(new Map([['reason', 'list']]), '+15550100016')).toEqual({ id: 0, name: '', phone: '+15550100016' });
    expect(incomingLead(new Map([['listCustomerId', '9']]), '+15550100016')).toEqual({ id: 0, name: '', phone: '+15550100016' });
  });

  it('with nothing attached: the number Twilio reports, and no lead to open', () => {
    expect(incomingLead(new Map(), '+15550100016')).toEqual({ id: 0, name: '', phone: '+15550100016' });
    expect(incomingLead(new Map([['leadId', 'x']]), undefined)).toEqual({ id: 0, name: '', phone: '' });
  });
});

describe('how the server rang this browser (T11)', () => {
  it('with nothing attached: alone, and not a transfer - every call before automated calls', () => {
    expect(ringKind(new Map([['leadId', '7']]))).toEqual({ group: false, transfer: null });
  });

  it('ring=group: several people at once', () => {
    expect(ringKind(new Map([['ring', 'group']]))).toEqual({ group: true, transfer: null });
  });

  it('reason=transfer: a lead put through from the automated call, with the question they said yes to', () => {
    const params = new Map([
      ['ring', 'group'],
      ['reason', 'transfer'],
      ['step', ' Offer '],
    ]);
    expect(ringKind(params)).toEqual({ group: true, transfer: { step: 'Offer' } });
    expect(ringKind(new Map([['reason', 'transfer']]))).toEqual({ group: false, transfer: { step: '' } });
  });

  it('anything else is not read as a group or a transfer', () => {
    expect(ringKind(new Map([['ring', 'GROUP'], ['reason', 'callback']]))).toEqual({ group: false, transfer: null });
  });
});
