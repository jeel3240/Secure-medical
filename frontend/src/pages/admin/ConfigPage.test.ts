/**
 * Admin > Configuration's words: a question's title, and - T24 - the call
 * script's placeholders and what picks a line; the address, and - B31 - the
 * bucket's name on its cards.
 */
import { describe, expect, it } from 'vitest';
import { bucketTitle, configAddress, pickedBy, placeholderText, questionTitle, readConfigTab, sharedMeta } from './ConfigPage';

describe('a question\'s title', () => {
  it('joins the name to what it asks, and never says one twice', () => {
    expect(questionTitle({ short: 'Q1-a', heading: 'Offers' })).toBe('Q1-a · Offers');
    expect(questionTitle({ short: 'Offers', heading: 'Offers' })).toBe('Offers');
  });
});

describe('the call script - T24', () => {
  it('shows what each placeholder stands for', () => {
    expect(placeholderText('first_name', null)).toBe('first name');
    // The voicemail's number is the calling number itself, once calling is set up.
    expect(placeholderText('callback_number', '+14805308582')).toBe('(480) 530-8582');
    expect(placeholderText('callback_number', null)).toBe('our number');
    expect(placeholderText('place', null)).toBe('2, 3…');
    expect(placeholderText('something_new', null)).toBe('something new');
  });

  it('says what picks a line: its key, and the words heard for it', () => {
    expect(pickedBy({ press: '1', words: ['yes', 'yeah'] })).toBe('Key 1, or: yes, yeah');
    expect(pickedBy({ press: '9', words: [] })).toBe('Key 9');
    expect(pickedBy({ press: null, words: [] })).toBeNull();
  });
});

describe('the tabs', () => {
  it('reads the tab from the address, Texts when there is none or it is not a tab', () => {
    expect(readConfigTab('calls')).toBe('calls');
    expect(readConfigTab('scoring')).toBe('scoring');
    expect(readConfigTab(null)).toBe('texts');
    expect(readConfigTab('nonsense')).toBe('texts');
  });
});

describe('one bucket at a time (B31)', () => {
  it('keeps the tab and the bucket in the address - the first of each is the plain address', () => {
    expect(configAddress('texts', 'antibiotics', 'antibiotics')).toEqual({});
    expect(configAddress('calls', 'antibiotics', 'antibiotics')).toEqual({ tab: 'calls' });
    expect(configAddress('texts', 'haircare', 'antibiotics')).toEqual({ bucket: 'haircare' });
    expect(configAddress('scoring', 'haircare', 'antibiotics')).toEqual({ tab: 'scoring', bucket: 'haircare' });
    expect(configAddress('scoring', '', 'antibiotics')).toEqual({ tab: 'scoring' });
  });

  it('names the bucket on its cards only with more than one', () => {
    expect(bucketTitle('Messages', 'Hair care')).toBe('Messages · Hair care');
    expect(bucketTitle('Messages', null)).toBe('Messages');
  });

  it('says a shared card is every bucket\'s only with more than one', () => {
    expect(sharedMeta('Score bands', true)).toBe('Score bands · every bucket');
    expect(sharedMeta(null, true)).toBe('Every bucket');
    expect(sharedMeta('Score bands', false)).toBe('Score bands');
    expect(sharedMeta(null, false)).toBeNull();
  });
});

