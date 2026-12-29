import twilio from 'twilio';
import type { TwilioSettings } from '../twilio-settings';
import { NO_SCRIPT_GOODBYE } from '../ai/after';
import { HINTS } from '../ai/relay-messages';
import { ANTIBIOTICS_LINES as LINES } from '../core/call-script-fixtures';
import {
  AUTO_ANSWER_PATH,
  autoCallUrl,
  dialTwiml,
  emptyTwiml,
  endTwiml,
  hangupTwiml,
  HOLD_MUSIC,
  holdTrack,
  holdTrackIndex,
  holdTwiml,
  isFromTwilio,
  mintCallToken,
  missedCallTwiml,
  recordingNoticeTwiml,
  refusalTwiml,
  ringAgentTwiml,
  seriTwiml,
  TOKEN_TTL_SECONDS,
  transferTwiml,
  voicemailTwiml,
} from './twilio';

const SETTINGS: TwilioSettings = {
  accountSid: `AC${'1'.repeat(32)}`,
  authToken: 'f'.repeat(32),
  apiKey: `SK${'2'.repeat(32)}`,
  apiSecret: 'S'.repeat(32),
  twimlAppSid: `AP${'3'.repeat(32)}`,
  callerId: '+14804708259',
  publicUrl: 'https://calls.example.com',
  identityPrefix: '',
};

const payload = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());

describe('the browser call token', () => {
  it('carries this server\'s identity prefix, so a laptop is never named like production', () => {
    const { token, identity } = mintCallToken({ ...SETTINGS, identityPrefix: 'dev-' }, 21);
    expect(identity).toBe('dev-agent-21');
    expect(payload(token).grants.identity).toBe('dev-agent-21');
  });

  it('lets one agent place calls through our TwiML App, and be rung as that agent', () => {
    const { token, identity } = mintCallToken(SETTINGS, 21);
    const claims = payload(token);
    expect(identity).toBe('agent-21');
    expect(claims.iss).toBe(SETTINGS.apiKey);
    expect(claims.sub).toBe(SETTINGS.accountSid);
    expect(claims.grants.identity).toBe('agent-21');
    expect(claims.grants.voice.outgoing.application_sid).toBe(SETTINGS.twimlAppSid);
    // Incoming: so a lead calling back can ring this agent's browser.
    expect(claims.grants.voice.incoming.allow).toBe(true);
    expect(claims.exp - claims.iat).toBe(TOKEN_TTL_SECONDS);
  });
});

describe('telling Twilio how to connect', () => {
  it('dials the lead from our number, rings until answered, and reports how it ended', () => {
    const xml = dialTwiml(SETTINGS, '+16025550147', 'CA100');
    expect(xml).toContain('callerId="+14804708259"');
    expect(xml).toContain('answerOnBridge="true"');
    expect(xml).toContain('statusCallback="https://calls.example.com/api/webhooks/twilio/status"');
    expect(xml).toMatch(/<Number[^>]*>\+16025550147<\/Number>/);
  });

  it('asks Twilio whether a person or a machine picks up, and to say which call it was', () => {
    const xml = dialTwiml(SETTINGS, '+16025550147', 'CA100');
    expect(xml).toContain('machineDetection="Enable"');
    expect(xml).toContain('amdStatusCallback="https://calls.example.com/api/webhooks/twilio/answered-by?call=CA100"');
    expect(xml).toContain('amdStatusCallbackMethod="POST"');
  });

  it('does not record without a transcription service', () => {
    expect(dialTwiml(SETTINGS, '+16025550147', 'CA100')).not.toContain('record=');
  });

  it('with one, records the call in two channels and says which call the recording is for', () => {
    const xml = dialTwiml({ ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, '+16025550147', 'CA100');
    expect(xml).toContain('record="record-from-answer-dual"');
    expect(xml).toContain('recordingStatusCallback="https://calls.example.com/api/webhooks/twilio/recording?call=CA100"');
    expect(xml).toContain('recordingStatusCallbackEvent="completed"');
  });

  it('a recorded call we place tells the lead so before connecting them; an unrecorded one says nothing', () => {
    const recorded = dialTwiml({ ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, '+16025550147', 'CA100');
    expect(recorded).toContain('url="https://calls.example.com/api/webhooks/twilio/notice"');
    expect(dialTwiml(SETTINGS, '+16025550147', 'CA100')).not.toContain('/notice');
    expect(recordingNoticeTwiml()).toContain('<Say>This call may be recorded and transcribed for quality, training, and service purposes. By continuing, you consent to the recording and transcription.</Say>');
  });

  it('a refusal says why, then hangs up', () => {
    expect(refusalTwiml('Pick up this lead first.')).toMatch(/<Say>Pick up this lead first\.<\/Say><Hangup\/>/);
  });
});

describe('a lead calling our number', () => {
  it('rings the browser by this server\'s name for the agent - never another copy\'s', () => {
    const lead = { id: 7, name: 'Priya Sharma', phone: '+16025550147' };
    expect(ringAgentTwiml({ ...SETTINGS, identityPrefix: 'dev-' }, 21, lead, 'CA300')).toContain(
      '<Identity>dev-agent-21</Identity>'
    );
  });

  it('rings one agent’s browser for 20 seconds, saying who is calling', () => {
    const xml = ringAgentTwiml(SETTINGS, 21, { id: 7, name: 'Priya Sharma', phone: '+16025550147' }, 'CA300');
    expect(xml).toContain('timeout="20"');
    expect(xml).toContain('<Identity>agent-21</Identity>');
    expect(xml).toContain('<Parameter name="leadId" value="7"/>');
    expect(xml).toContain('<Parameter name="leadName" value="Priya Sharma"/>');
    expect(xml).toContain('<Parameter name="leadPhone" value="+16025550147"/>');
    // Reported when it ends, and asked what to say if nobody picked up.
    expect(xml).toContain('statusCallback="https://calls.example.com/api/webhooks/twilio/status"');
    expect(xml).toContain('action="https://calls.example.com/api/webhooks/twilio/incoming/after"');
  });

  it('records an incoming call too, when there is a transcription service', () => {
    const lead = { id: 7, name: 'Priya Sharma', phone: '+16025550147' };
    const xml = ringAgentTwiml({ ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, 21, lead, 'CA300');
    expect(xml).toContain('record="record-from-answer-dual"');
    expect(xml).toContain('/api/webhooks/twilio/recording?call=CA300');
    expect(ringAgentTwiml(SETTINGS, 21, lead, 'CA300')).not.toContain('record=');
  });

  it('a recorded incoming call: the lead hears the notice first, then the agent rings', () => {
    const lead = { id: 7, name: 'Priya Sharma', phone: '+16025550147' };
    const xml = ringAgentTwiml({ ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` }, 21, lead, 'CA300');
    expect(xml.indexOf('<Say>This call may be recorded')).toBeGreaterThan(-1);
    expect(xml.indexOf('<Say>This call may be recorded')).toBeLessThan(xml.indexOf('<Dial'));
    expect(ringAgentTwiml(SETTINGS, 21, lead, 'CA300')).not.toContain('<Say>');
  });

  it('unanswered, says the line it is given - the lead\'s bucket\'s - and hangs up', () => {
    expect(missedCallTwiml('Thanks for calling. We will call you back.')).toMatch(/<Say>Thanks for calling\. We will call you back\.<\/Say><Hangup\/>/);
  });

  it('answered and over, has nothing more to say', () => {
    expect(emptyTwiml()).toMatch(/<Response\s*\/>/);
  });
});

describe('checking a request came from Twilio', () => {
  const params = { CallSid: 'CA1', From: 'client:agent-21' };
  const path = '/api/webhooks/twilio/voice';
  const signature = twilio.getExpectedTwilioSignature(SETTINGS.authToken, SETTINGS.publicUrl + path, params);

  it('accepts Twilio’s signature over our public URL', () => {
    expect(isFromTwilio(SETTINGS, { signature, path, params })).toBe(true);
  });

  it('refuses no signature, a changed field, or another URL', () => {
    expect(isFromTwilio(SETTINGS, { signature: undefined, path, params })).toBe(false);
    expect(isFromTwilio(SETTINGS, { signature, path, params: { ...params, From: 'client:agent-1' } })).toBe(false);
    expect(isFromTwilio(SETTINGS, { signature, path: '/api/webhooks/twilio/status', params })).toBe(false);
  });
});

describe('the automated call, in Twilio\'s words (T12)', () => {
  it('names the call\'s row in every webhook address, with anything else it needs', () => {
    expect(autoCallUrl(SETTINGS, AUTO_ANSWER_PATH, 42)).toBe('https://calls.example.com/api/webhooks/twilio/auto/answer?call=42');
    expect(autoCallUrl(SETTINGS, '/x', 42, { offer: 3, rung: '16,21' })).toBe('https://calls.example.com/x?call=42&offer=3&rung=16%2C21');
  });

  it('ends: says the lines in the bucket\'s voice, then hangs up - no listening, nothing before them', () => {
    const end = { kind: 'end' as const, say: [NO_SCRIPT_GOODBYE], result: 'callback_booked' as const };
    expect(endTwiml(LINES, end)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Google.en-US-Chirp3-HD-Leda">' +
        "Sorry, we're having trouble on this line. Someone from our team will call you back. Have a great day!</Say><Hangup/></Response>"
    );
    expect(endTwiml({ voice: 'Polly.Joanna' }, { kind: 'end', say: [LINES.busyBody, 'Goodbye.'], result: 'transfer_missed' })).toMatch(
      /<Response><Say voice="Polly\.Joanna">[^<]+<\/Say><Say voice="Polly\.Joanna">Goodbye\.<\/Say><Hangup\/><\/Response>$/
    );
  });

  it('ends a call it cannot act on without a word', () => {
    expect(hangupTwiml()).toMatch(/<Response><Hangup\/><\/Response>$/);
  });
});

describe('the transfer, in Twilio\'s words (T15a, T15b)', () => {
  const base = {
    callId: 42,
    callSid: 'CA900',
    lines: LINES,
    say: ['Great, connecting you with a live agent now. Please hold.'],
    notice: true,
    agentIds: [16, 21],
    holderFirst: false,
    party: { kind: 'lead' as const, lead: { id: 7, name: 'Priya Sharma', phone: '+15550100016' } },
    ringSeconds: 25,
  };

  it('the line, then every free person rung together, for the ring time, the end going to /auto/after', () => {
    const xml = transferTwiml({ ...SETTINGS, identityPrefix: 'dev-' }, base);
    expect(xml).toContain('<Say voice="Google.en-US-Chirp3-HD-Leda">Great, connecting you with a live agent now. Please hold.</Say><Dial');
    expect(xml).toContain('timeout="25"');
    expect(xml).toContain('action="https://calls.example.com/api/webhooks/twilio/auto/after?call=42&amp;rung=16%2C21"');
    expect(xml.match(/<Client /g)).toHaveLength(2);
    expect(xml).toContain('<Identity>dev-agent-16</Identity>');
    expect(xml).toContain('<Identity>dev-agent-21</Identity>');
  });

  it('accepting runs /auto/claim on the person\'s leg; no per-person end reports - only the whole ring\'s end can say who let it ring out', () => {
    const xml = transferTwiml(SETTINGS, base);
    expect(xml.split('<Client url="https://calls.example.com/api/webhooks/twilio/auto/claim?call=42" method="POST">')).toHaveLength(3);
    expect(xml).not.toContain('statusCallback');
  });

  it('each ring says who is calling, and that it is a transfer of a yes (T11) - no step: every call is Seri\'s (B54)', () => {
    const xml = transferTwiml(SETTINGS, base);
    for (const [name, value] of [
      ['leadId', '7'],
      ['leadName', 'Priya Sharma'],
      ['leadPhone', '+15550100016'],
      ['ring', 'group'],
      ['reason', 'transfer'],
    ]) {
      expect(xml.split(`<Parameter name="${name}" value="${value}"/>`)).toHaveLength(3);
    }
    expect(xml).not.toContain('<Parameter name="step"');
    expect(xml).not.toMatch(/[?&;]step=/);
    // A lead's ring is as before: no call id (C23).
    expect(xml).not.toContain('<Parameter name="callId"');
  });

  it('a list customer\'s 1 (C14): their first name and their list, reason list, the call\'s id (C23) - nothing of a lead, never their number', () => {
    const xml = transferTwiml(SETTINGS, { ...base, party: { kind: 'list', customer: { id: 9, firstName: 'Cleo', listName: 'December' } } });
    for (const [name, value] of [
      ['listCustomerId', '9'],
      ['customerName', 'Cleo'],
      ['listName', 'December'],
      ['callId', '42'],
      ['ring', 'group'],
      ['reason', 'list'],
    ]) {
      expect(xml.split(`<Parameter name="${name}" value="${value}"/>`)).toHaveLength(3);
    }
    expect(xml).not.toMatch(/<Parameter name="lead/);
    expect(xml).not.toContain('+1555');
    expect(xml).toContain('/auto/claim?call=42');
  });

  it('a list customer with no first name: an empty name, not "null"', () => {
    const xml = transferTwiml(SETTINGS, { ...base, party: { kind: 'list', customer: { id: 9, firstName: null, listName: 'December' } } });
    expect(xml).toContain('<Parameter name="customerName" value=""/>');
  });

  it('on a recorded call: the notice before the ringing, and the recording from the answer, both sides apart', () => {
    const recorded = { ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` };
    const xml = transferTwiml(recorded, base);
    expect(xml).toContain('This call may be recorded and transcribed');
    expect(xml.indexOf('may be recorded')).toBeLessThan(xml.indexOf('<Dial'));
    expect(xml).toContain('record="record-from-answer-dual"');
    expect(xml).toContain('recordingStatusCallback="https://calls.example.com/api/webhooks/twilio/recording?call=CA900"');
    expect(transferTwiml(SETTINGS, base)).not.toContain('record=');
  });

  it('the lead\'s own agent alone first: /auto/after is told who, so the others are rung next (T15b)', () => {
    const xml = transferTwiml(SETTINGS, { ...base, agentIds: [21], holderFirst: true });
    expect(xml.match(/<Client /g)).toHaveLength(1);
    expect(xml).toContain('<Identity>agent-21</Identity>');
    expect(xml).toContain('action="https://calls.example.com/api/webhooks/twilio/auto/after?call=42&amp;holder=21"');
    // Shared all the same: it goes on without them - cleared quietly, declined while busy (T11).
    expect(xml).toContain('<Parameter name="ring" value="group"/>');
  });

  it('the ring after them: nothing said, and no notice again - the lead has heard it', () => {
    const recorded = { ...SETTINGS, transcriptionServiceSid: `GA${'4'.repeat(32)}` };
    const xml = transferTwiml(recorded, { ...base, say: [], notice: false });
    expect(xml).not.toContain('<Say');
    expect(xml).toMatch(/<Response><Dial /);
    expect(xml).toContain('record="record-from-answer-dual"');
  });
});

describe('on hold, in Twilio\'s words (T16)', () => {
  it('a "yes" just put on hold: the lines, then straight to /auto/hold - no music yet', () => {
    const xml = holdTwiml(SETTINGS, { callId: 42, lines: LINES, say: ['Please hold.', LINES.holdBody], track: null });
    expect(xml).toContain('<Say voice="Google.en-US-Chirp3-HD-Leda">Please hold.</Say><Say voice="Google.en-US-Chirp3-HD-Leda">All our agents');
    expect(xml).not.toContain('<Play>');
    expect(xml).toMatch(/<Redirect method="POST">https:\/\/calls\.example\.com\/api\/webhooks\/twilio\/auto\/hold\?call=42<\/Redirect><\/Response>$/);
  });

  it('waiting: the place, a track, then back to /auto/hold when it ends', () => {
    const xml = holdTwiml(SETTINGS, { callId: 42, lines: LINES, say: ['You are next.'], track: HOLD_MUSIC[0] });
    expect(xml).toContain(`You are next.</Say><Play>${HOLD_MUSIC[0]}</Play><Redirect method="POST">`);
  });

  it('Twilio\'s classical tracks, over https, each ending into the next - none twice running (review M21)', () => {
    expect(HOLD_MUSIC.length).toBeGreaterThan(1);
    for (const track of HOLD_MUSIC) expect(track).toMatch(/^https:\/\/s3\.amazonaws\.com\/com\.twilio\.music\.classical\/.+\.mp3$/);
    expect(holdTrack(0)).toBe(HOLD_MUSIC[0]);
    expect(holdTrack(1)).toBe(HOLD_MUSIC[1]);
    expect(holdTrack(HOLD_MUSIC.length)).toBe(HOLD_MUSIC[0]);
    expect(holdTrack(-1)).toBe(HOLD_MUSIC[HOLD_MUSIC.length - 1]);
    // The count the hold page reads back decides; minutes waited only without one.
    expect(holdTrackIndex('3', 400)).toBe(3);
    expect(holdTrackIndex(undefined, 5 * 60)).toBe(5);
    expect(holdTrackIndex('x', 0)).toBe(0);
    // Counted by minutes, a first track ending 6 minutes and some in began the list again; counted, the second.
    const minutesBack = holdTrackIndex(undefined, HOLD_MUSIC.length * 60 + 30);
    expect(holdTrack(minutesBack)).toBe(HOLD_MUSIC[0]);
    expect(holdTrack(holdTrackIndex('1', HOLD_MUSIC.length * 60 + 30))).toBe(HOLD_MUSIC[1]);
  });

  it('the count goes with the music: back to the hold page, told which track comes next', () => {
    const xml = holdTwiml(SETTINGS, { callId: 42, lines: LINES, say: ['You are next.'], track: HOLD_MUSIC[2], nextTrack: 3 });
    expect(xml).toContain('/auto/hold?call=42&amp;track=3</Redirect>');
    expect(holdTwiml(SETTINGS, { callId: 42, lines: LINES, say: [], track: null, nextTrack: 3 })).toContain('/auto/hold?call=42</Redirect>');
  });
});

describe('the voicemail message, in Twilio\'s words (T18)', () => {
  it('said in the bucket\'s voice, our number digit by digit, a second\'s quiet, then the call ends - nothing before it', () => {
    expect(voicemailTwiml(SETTINGS, LINES)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Google.en-US-Chirp3-HD-Leda">' +
        "Hi, this is Seri calling from eDrugstore with a quick message - we're offering antibiotics at 25% off right now. " +
        "We'd love to connect. Please call us back at 4 8 0, 4 7 0, 8 2 5 9. Thanks, and have a great day!</Say>" +
        '<Pause length="1"/><Hangup/></Response>'
    );
  });
});

describe('the call connected to Seri, in Twilio\'s words (A13)', () => {
  it('her relay, the settings heard on the dev number, her greeting, our row, and where her part ends - nothing said first', () => {
    expect(seriTwiml(SETTINGS, { callId: 42, greeting: 'Hi, is this John?' })).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response>' +
        '<Connect action="https://calls.example.com/api/webhooks/twilio/auto/ai-after?call=42" method="POST">' +
        '<ConversationRelay url="wss://calls.example.com/api/ai/relay" welcomeGreeting="[friendly] Hi, is this John?"' +
        ' ttsProvider="ElevenLabs" voice="9BWtsMINqrJLrRacOk9x-v4-0.4_0.8"' +
        ' transcriptionProvider="Deepgram" speechModel="flux"' +
        ' interruptible="speech" interruptSensitivity="low" ignoreBackchannel="true"' +
        ' elevenlabsTextNormalization="on" dtmfDetection="true" events="speaker-events" applicationReconnect="true" partialPrompts="true" eotThreshold="0.6"' +
        ` echoPromptFiltering="true" hints="${HINTS.join(',')}">` +
        '<Parameter name="call" value="42"/></ConversationRelay></Connect></Response>'
    );
  });

  it('the relay\'s address carries no query - Twilio signs it as written, and the relay checks exactly that (A10)', () => {
    const xml = seriTwiml(SETTINGS, { callId: 7, greeting: 'Hi there!' });
    expect(/<ConversationRelay url="([^"]*)"/.exec(xml)![1]).toBe('wss://calls.example.com/api/ai/relay');
    expect(xml).toContain('<Parameter name="call" value="7"/>');
  });

  it('why the call is hers, her comeback, and where her part ends (F10)', () => {
    const own = seriTwiml(SETTINGS, { callId: 7, greeting: 'Hi there!' });
    expect(own).not.toContain('name="mode"');
    expect(own).not.toContain('name="back"');
    const intake = seriTwiml(SETTINGS, { callId: 7, greeting: 'Hi there!', mode: 'intake', back: true, actionPath: '/api/webhooks/twilio/incoming/seri-after' });
    expect(intake).toContain('<Parameter name="mode" value="intake"/>');
    expect(intake).toContain('<Parameter name="back" value="1"/>');
    expect(intake).toContain('action="https://calls.example.com/api/webhooks/twilio/incoming/seri-after?call=7"');
  });

  it('a name with a character XML would break on is escaped, not cut', () => {
    expect(seriTwiml(SETTINGS, { callId: 42, greeting: 'Hi, is this Mary & Jo?' })).toContain(
      'welcomeGreeting="[friendly] Hi, is this Mary &amp; Jo?"'
    );
  });
});
