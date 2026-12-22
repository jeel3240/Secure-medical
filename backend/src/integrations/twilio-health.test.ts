import type { TwilioSettings } from '../twilio-settings';
import { callingCheck, type CallingSetup } from './twilio-health';

const SETTINGS: TwilioSettings = {
  accountSid: `AC${'1'.repeat(32)}`,
  authToken: 'f'.repeat(32),
  apiKey: `SK${'2'.repeat(32)}`,
  apiSecret: 'S'.repeat(32),
  twimlAppSid: `AP${'3'.repeat(32)}`,
  callerId: '+14804708259',
  publicUrl: 'https://leads.example.com',
  identityPrefix: '',
};

const HERE: CallingSetup = {
  reached: true,
  appVoiceUrl: 'https://leads.example.com/api/webhooks/twilio/voice',
  numberFound: true,
  numberVoiceUrl: 'https://leads.example.com/api/webhooks/twilio/incoming',
  numberApplicationSid: null,
};

describe('is calling still wired to this server', () => {
  it('ok when the TwiML App and the phone number both point here', () => {
    expect(callingCheck(SETTINGS, HERE)).toMatchObject({ name: 'calling', status: 'ok', message: null });
  });

  it('calling not set up is no verdict, not a fault', () => {
    expect(callingCheck(null, null)).toEqual({ name: 'calling', status: 'info', message: null, detail: { enabled: false } });
  });

  it('degraded when the phone number points at another deployment - incoming calls go there, silently', () => {
    const laptop = { ...HERE, numberVoiceUrl: 'https://some-tunnel.trycloudflare.com/api/webhooks/twilio/incoming' };
    const check = callingCheck(SETTINGS, laptop);
    expect(check.status).toBe('degraded');
    expect(check.message).toMatch(/Incoming calls are not reaching this server.*twilio:configure/);
    expect(check.detail.numberVoiceUrl).toBe(laptop.numberVoiceUrl);
  });

  it('degraded when the number has no Voice URL, or a TwiML App set over it', () => {
    expect(callingCheck(SETTINGS, { ...HERE, numberVoiceUrl: null }).status).toBe('degraded');
    expect(callingCheck(SETTINGS, { ...HERE, numberApplicationSid: `AP${'9'.repeat(32)}` }).status).toBe('degraded');
  });

  it('degraded when the TwiML App points elsewhere - calls agents place will fail', () => {
    const check = callingCheck(SETTINGS, { ...HERE, appVoiceUrl: 'https://old.example.com/api/webhooks/twilio/voice' });
    expect(check).toMatchObject({ status: 'degraded' });
    expect(check.message).toMatch(/Calls agents place will fail/);
  });

  it('degraded when the number is not on the account', () => {
    const check = callingCheck(SETTINGS, { ...HERE, numberFound: false, numberVoiceUrl: null });
    expect(check.message).toBe('+14804708259 is not a number on the Twilio account.');
  });

  it('degraded, and says so, when Twilio cannot be asked', () => {
    const check = callingCheck(SETTINGS, { reached: false, error: 'ECONNRESET' });
    expect(check).toMatchObject({ status: 'degraded', message: 'Twilio could not be reached to check the calling setup.' });
  });

  it('never puts a secret in the report', () => {
    const text = JSON.stringify(callingCheck(SETTINGS, HERE));
    expect(text).not.toContain(SETTINGS.authToken);
    expect(text).not.toContain(SETTINGS.apiSecret);
  });

  describe('the pay-per-call numbers (E01)', () => {
    const POINTED = { bucketKey: 'antibiotics', found: true, voiceUrl: HERE.numberVoiceUrl, applicationSid: null };

    it('ok when each points here, listed by bucket', () => {
      const check = callingCheck(SETTINGS, { ...HERE, payPerCall: [POINTED] });
      expect(check.status).toBe('ok');
      expect(check.detail.payPerCall).toEqual([{ bucket: 'antibiotics', found: true, voiceUrl: HERE.numberVoiceUrl }]);
    });

    it('degraded when one is not on the account - named by its bucket, never the number', () => {
      const check = callingCheck(SETTINGS, { ...HERE, payPerCall: [{ ...POINTED, found: false, voiceUrl: null }] });
      expect(check).toMatchObject({ status: 'degraded' });
      expect(check.message).toBe("antibiotics's pay-per-call number is not a number on the Twilio account. Check TWILIO_PAY_PER_CALL_NUMBERS.");
    });

    it('degraded when one points elsewhere, or has a TwiML App over it', () => {
      const elsewhere = callingCheck(SETTINGS, { ...HERE, payPerCall: [{ ...POINTED, voiceUrl: 'https://vendor.example.com/route' }] });
      expect(elsewhere.message).toMatch(/Pay-per-call calls for antibiotics are not reaching this server.*twilio:configure/);
      const app = callingCheck(SETTINGS, { ...HERE, payPerCall: [{ ...POINTED, applicationSid: `AP${'9'.repeat(32)}` }] });
      expect(app.status).toBe('degraded');
    });

    it('none: as before, no pay-per-call in the report', () => {
      expect(callingCheck(SETTINGS, { ...HERE, payPerCall: [] }).detail).not.toHaveProperty('payPerCall');
    });
  });
});
