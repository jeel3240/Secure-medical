/**
 * Antibiotics' call lines as migrations 035 and 036 move them onto its bucket
 * (B50, B53), for tests - so the lines a test uses are the ones a lead hears.
 * Not used by the app, which loads them from the database (`db/call-script.ts`).
 * `scripts/call-script-live-check.ts` compares these with the database, so the
 * two cannot drift apart. The robot's script was here too until B54.
 */

import type { CallLines } from './call-script';

/** Antibiotics' call lines - its bucket's since 035 and 036 (B50, B53), copied there from its script; the voice Leda since 050; the next-day voicemail since 066 (F28). */
export const ANTIBIOTICS_LINES: CallLines = {
  voice: 'Google.en-US-Chirp3-HD-Leda',
  optOutWords: ['stop calling', 'stop', 'remove me', 'take me off', 'do not call', "don't call", 'unsubscribe'],
  optOutBody: 'Okay, we will not call you again. Goodbye.',
  voicemailBody:
    "Hi, this is Seri calling from eDrugstore with a quick message - we're offering antibiotics at 25% off right now. We'd love to connect. Please call us back at {callback_number}. Thanks, and have a great day!",
  linkText:
    'eDrugstore: Here is your link to see our medications at discount prices: https://www.edrugstore.com/anti-ez Reply STOP to opt out.',
  busyBody: 'All our agents are busy right now. An agent will call you back shortly.',
  holdBody: 'All our agents are on other calls. Please stay on the line.',
  holdNextBody: 'You are next.',
  holdPlaceBody: 'You are number {place} in line.',
  callBackVoicemailBody:
    'Hi {first_name}, this is Seri from eDrugstore. We saw you called us {called_day} and wanted to get back to you. Please call us back at {callback_number}. Thank you, and have a great day!',
};
