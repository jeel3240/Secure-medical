import { checkLeadDetails, detailsChanged, EMAIL_MAX, NAME_MAX } from './lead-details';

describe('a lead\'s name and email, as typed (E06)', () => {
  it('each trimmed; empty is none; a field not sent left out', () => {
    expect(checkLeadDetails({ firstName: '  Priya ', lastName: '', email: ' priya@example.com ' })).toEqual({
      ok: true,
      details: { firstName: 'Priya', lastName: null, email: 'priya@example.com' },
    });
    expect(checkLeadDetails({ email: null })).toEqual({ ok: true, details: { email: null } });
    expect(checkLeadDetails({ lastName: 'Sharma' })).toEqual({ ok: true, details: { lastName: 'Sharma' } });
  });

  it.each([
    ['not text', { firstName: 42 }, { firstName: 'invalid' }],
    ['a control character', { lastName: 'Sh\u0000arma' }, { lastName: 'invalid' }],
    ['not an email', { email: 'priya at example' }, { email: 'invalid' }],
    ['a name too long', { firstName: 'a'.repeat(NAME_MAX + 1) }, { firstName: 'too_long' }],
    ['an email too long', { email: `${'a'.repeat(EMAIL_MAX)}@example.com` }, { email: 'too_long' }],
    ['nothing sent', {}, { firstName: 'invalid' }],
    ['no object at all', 'Priya', { firstName: 'invalid' }],
  ])('%s: refused, by field', (_, body, faults) => {
    expect(checkLeadDetails(body)).toEqual({ ok: false, faults });
  });

  it('a name at the limit is kept', () => {
    expect(checkLeadDetails({ firstName: 'a'.repeat(NAME_MAX) }).ok).toBe(true);
  });
});

describe('what a save changes', () => {
  const WAS = { firstName: null, lastName: null, email: 'old@example.com' };

  it('each field that differs, from and to', () => {
    expect(detailsChanged(WAS, { firstName: 'Priya', email: 'new@example.com' })).toEqual({
      firstName: { from: null, to: 'Priya' },
      email: { from: 'old@example.com', to: 'new@example.com' },
    });
  });

  it('nothing different, nothing changed - a field not sent is not cleared', () => {
    expect(detailsChanged(WAS, { email: 'old@example.com' })).toEqual({});
    expect(detailsChanged(WAS, { firstName: null })).toEqual({});
  });

  it('cleared is a change to none', () => {
    expect(detailsChanged(WAS, { email: null })).toEqual({ email: { from: 'old@example.com', to: null } });
  });
});
