/**
 * A stop heard on the automated call - A11, docs/AI-AGENT.md section 2.
 *
 * The stop words are the bucket's own (B50), through the fixture the live
 * check holds to the database, so these are the sentences a lead might really
 * say. Understanding the robot script's answers was tested here until B54.
 */
import { normaliseSpeech, saysStop } from './answers';
import { ANTIBIOTICS_LINES } from './call-script-fixtures';

describe('normaliseSpeech', () => {
  it('lowercases and turns everything that is not a letter or digit into one space', () => {
    expect(normaliseSpeech("Don't text me!")).toBe('don t text me');
    expect(normaliseSpeech('  Yes,   I am.  ')).toBe('yes i am');
  });

  it('is empty for nothing, and for a sentence too long to be a stop word', () => {
    expect(normaliseSpeech(null)).toBe('');
    expect(normaliseSpeech('   ')).toBe('');
    expect(normaliseSpeech('a'.repeat(301))).toBe('');
  });
});

describe('a stop said to Seri - saysStop (A11)', () => {
  const stop = (text: string) => saysStop(text, ANTIBIOTICS_LINES.optOutWords);

  it.each([
    'Stop calling me.',
    "Please don't call me again",
    'Do not call this number',
    'Take me off your list',
    'Remove me',
    'I said stop calling, okay?',
    'Look, I am busy, I have told you people before, please just remove me from whatever list this is',
  ])('a stop phrase, anywhere: "%s"', (text) => expect(stop(text)).toBe(true));

  it.each(['Stop.', 'stop', 'Stop it.', 'No, stop.', 'Just stop, please.', 'Stop. Stop.', 'Unsubscribe'])(
    'a one-word stop said on its own: "%s"',
    (text) => expect(stop(text)).toBe(true)
  );

  it.each([
    'Do I need to stop my other medicine?',
    'Can I stop taking it early?',
    'Stop, I have a question',
    "Don't stop, tell me more",
    'Nine',
    '9',
    'Who is this?',
    '',
    '   ',
  ])('not a stop - hers to answer: "%s"', (text) => expect(stop(text)).toBe(false));

  it('no length limit: a long turn is still read', () => {
    expect(stop(`${'I really do not want this. '.repeat(20)}Stop calling me.`)).toBe(true);
  });
});
