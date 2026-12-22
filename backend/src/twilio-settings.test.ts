import { formAddress, readTwilioSettings } from './twilio-settings';

const hex = (n: number) => 'a'.repeat(n);
const FULL = {
  TWILIO_ACCOUNT_SID: `AC${hex(32)}`,
  TWILIO_AUTH_TOKEN: hex(32),
  TWILIO_API_KEY: `SK${hex(32)}`,
  TWILIO_API_SECRET: 'Abc123'.padEnd(32, 'x'),
  TWILIO_TWIML_APP_SID: `AP${hex(32)}`,
  TWILIO_PHONE_NUMBER: '+14804708259',
  PUBLIC_URL: 'https://calls.example.com/',
};

describe('browser calling settings', () => {
  it('are off when no Twilio variable is set, even with PUBLIC_URL', () => {
    expect(readTwilioSettings({})).toEqual({ status: 'off' });
    expect(readTwilioSettings({ PUBLIC_URL: FULL.PUBLIC_URL, TWILIO_ACCOUNT_SID: '  ' })).toEqual({ status: 'off' });
  });

  it('are on with every one set, the public URL without its trailing slash', () => {
    const result = readTwilioSettings(FULL);
    expect(result.status).toBe('on');
    if (result.status === 'on') {
      expect(result.settings.publicUrl).toBe('https://calls.example.com');
      expect(result.settings.callerId).toBe('+14804708259');
    }
  });

  it('name what is missing when only some are set', () => {
    const { TWILIO_API_SECRET: _secret, PUBLIC_URL: _url, ...partial } = FULL;
    expect(readTwilioSettings(partial)).toEqual({
      status: 'incomplete',
      missing: ['TWILIO_API_SECRET', 'PUBLIC_URL'],
    });
  });

  it.each([
    ['an account SID where the API key goes', { TWILIO_API_KEY: FULL.TWILIO_ACCOUNT_SID }, 'TWILIO_API_KEY'],
    ['a number without its country code', { TWILIO_PHONE_NUMBER: '4804708259' }, 'TWILIO_PHONE_NUMBER'],
    ['a public URL that is not https', { PUBLIC_URL: 'http://calls.example.com' }, 'PUBLIC_URL'],
  ])('call %s incomplete, by name', (_, override, name) => {
    expect(readTwilioSettings({ ...FULL, ...override })).toEqual({ status: 'incomplete', missing: [name] });
  });

  it('transcription is optional and apart from the seven: unset, calls work and nothing is recorded', () => {
    const result = readTwilioSettings(FULL);
    expect(result.status === 'on' && result.settings.transcriptionServiceSid).toBeNull();
  });

  it('transcription switches on with a well-formed service id', () => {
    const sid = `GA${hex(32)}`;
    const result = readTwilioSettings({ ...FULL, TWILIO_TRANSCRIPTION_SERVICE_SID: sid });
    expect(result.status === 'on' && result.settings.transcriptionServiceSid).toBe(sid);
  });

  it('a malformed one is named, like any other setting', () => {
    expect(readTwilioSettings({ ...FULL, TWILIO_TRANSCRIPTION_SERVICE_SID: 'IS123' })).toEqual({
      status: 'incomplete',
      missing: ['TWILIO_TRANSCRIPTION_SERVICE_SID'],
    });
  });

  it('the identity prefix is optional and empty unless set - production keeps its names', () => {
    const result = readTwilioSettings(FULL);
    expect(result.status === 'on' && result.settings.identityPrefix).toBe('');
  });

  it.each(['dev-', 'jeel-', 'test2-'])('the identity prefix %p is used as given', (prefix) => {
    const result = readTwilioSettings({ ...FULL, TWILIO_IDENTITY_PREFIX: ` ${prefix} ` });
    expect(result.status === 'on' && result.settings.identityPrefix).toBe(prefix);
  });

  it.each(['dev', 'Dev-', 'dev_', '-', 'dev--x', 'dev agent-', `${'a'.repeat(20)}-`])(
    'a malformed identity prefix %p is named, not used or dropped',
    (prefix) => {
      expect(readTwilioSettings({ ...FULL, TWILIO_IDENTITY_PREFIX: prefix })).toEqual({
        status: 'incomplete',
        missing: ['TWILIO_IDENTITY_PREFIX'],
      });
    }
  );

  it('an identity prefix alone does not switch calling on', () => {
    expect(readTwilioSettings({ TWILIO_IDENTITY_PREFIX: 'dev-' })).toEqual({ status: 'off' });
  });

  describe("the form's address, FORM_PUBLIC_URL (C17)", () => {
    it('unset: the form link opens at PUBLIC_URL, as in production', () => {
      const result = readTwilioSettings(FULL);
      expect(result.status === 'on' && result.settings).not.toHaveProperty('formPublicUrl');
      if (result.status === 'on') expect(formAddress(result.settings)).toBe('https://calls.example.com');
    });

    it('set: its own address, without its trailing slash', () => {
      const result = readTwilioSettings({ ...FULL, FORM_PUBLIC_URL: ' https://form.example.com/ ' });
      expect(result.status).toBe('on');
      if (result.status === 'on') expect(formAddress(result.settings)).toBe('https://form.example.com');
    });

    it('malformed - not https: named, like any other setting, never texted to a customer', () => {
      expect(readTwilioSettings({ ...FULL, FORM_PUBLIC_URL: 'http://form.example.com' })).toEqual({ status: 'incomplete', missing: ['FORM_PUBLIC_URL'] });
    });

    it('alone does not switch calling on', () => {
      expect(readTwilioSettings({ FORM_PUBLIC_URL: 'https://form.example.com' })).toEqual({ status: 'off' });
    });
  });

  describe('the pay-per-call numbers, TWILIO_PAY_PER_CALL_NUMBERS (E01)', () => {
    it('unset: none - a stranger on any number hears the goodbye, as before', () => {
      const result = readTwilioSettings(FULL);
      expect(result.status === 'on' && result.settings).not.toHaveProperty('payPerCall');
    });

    it('set: each number with its bucket', () => {
      const result = readTwilioSettings({ ...FULL, TWILIO_PAY_PER_CALL_NUMBERS: 'antibiotics:+14805550100, weight-loss:+16025550101' });
      expect(result.status === 'on' && result.settings.payPerCall).toEqual([
        { bucketKey: 'antibiotics', number: '+14805550100' },
        { bucketKey: 'weight-loss', number: '+16025550101' },
      ]);
    });

    it.each([
      ['a pair without its colon', 'antibiotics +14805550100'],
      ['a number twice', 'antibiotics:+14805550100,weight-loss:+14805550100'],
    ])('%s: named, like any other setting, never half used', (_, raw) => {
      expect(readTwilioSettings({ ...FULL, TWILIO_PAY_PER_CALL_NUMBERS: raw })).toEqual({
        status: 'incomplete',
        missing: ['TWILIO_PAY_PER_CALL_NUMBERS'],
      });
    });

    it('alone does not switch calling on', () => {
      expect(readTwilioSettings({ TWILIO_PAY_PER_CALL_NUMBERS: 'antibiotics:+14805550100' })).toEqual({ status: 'off' });
    });
  });
});
