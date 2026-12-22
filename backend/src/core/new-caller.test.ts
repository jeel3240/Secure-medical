import { callerCanBeLead } from './new-caller';

describe('who a call can make a lead of (E04, E08)', () => {
  it('a US or Canadian number', () => {
    expect(callerCanBeLead('+16025550147')).toBe(true);
    expect(callerCanBeLead(' +14165550187 ')).toBe(true);
  });

  it.each([
    ['Twilio\'s stand-in for a hidden number', '+266696687'],
    ['anonymous', 'anonymous'],
    ['no number at all', ''],
    ['abroad', '+442079460958'],
  ])('not %s - nobody could call them back', (_, from) => {
    expect(callerCanBeLead(from)).toBe(false);
  });
});
