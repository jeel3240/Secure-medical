/**
 * What the caller said to Seri, under the call - A19; a call to us, F17. Her lines
 * and theirs in order, then how her part ended; her comeback after a transfer
 * nobody took; and what she heard, open.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { formatDay, formatTime } from '../lib/format';
import { heardMarks, SeriConversation, seriEndedText } from './SeriConversation';

const turns = [
  { who: 'seri', text: 'Hi, is this John?' },
  { who: 'lead', text: "Yes. I'm driving, call me Monday at 3." },
  { who: 'seri', text: 'Sure, someone will call you Monday at 3 PM your time.' },
];

describe('her conversation under the call', () => {
  it('a chat, Lead and Seri in order, then how her part ended - closed until opened', () => {
    const at = '2026-11-16T20:00:00.000Z';
    const { container } = render(
      <SeriConversation detail={{ seri: { turns, ended: { action: 'book_callback', at, timeZone: 'America/New_York', reason: 'Wants to order' } } }} />
    );
    const details = container.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(screen.getByText('Seri', { selector: 'summary' })).toBeDefined();
    const lines = [...container.querySelectorAll('li')].map((li) => li.textContent);
    expect(lines).toEqual([
      'SeriHi, is this John?',
      "LeadYes. I'm driving, call me Monday at 3.",
      'SeriSure, someone will call you Monday at 3 PM your time.',
      `Booked a call back: ${formatDay(new Date(at))} ${formatTime(new Date(at))}`,
    ]);
    // The lead's name in the lead's colour, as in a transcript.
    expect(container.querySelectorAll('.transcript__line--lead')).toHaveLength(1);
  });

  it('a fallback: the action line says the script took the call', () => {
    render(<SeriConversation detail={{ seri: { turns: turns.slice(0, 2), ended: { action: 'fallback', why: 'model_slow' } } }} />);
    expect(screen.getByText('Seri stopped - the call did not finish with her')).toBeDefined();
  });

  it('she ended with nothing - the lead hung up: the chat alone', () => {
    const { container } = render(<SeriConversation detail={{ seri: { turns: turns.slice(0, 2), ended: null } }} />);
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });

  it('nothing for a call she did not take, or with nothing said and nothing ended', () => {
    expect(render(<SeriConversation detail={{ scriptResult: 'not_interested' }} />).container.innerHTML).toBe('');
    expect(render(<SeriConversation detail={{ seri: { turns: [], ended: null } }} />).container.innerHTML).toBe('');
  });
});

describe('a call to us she was on (F17)', () => {
  const heard = [
    { field: 'first_name', value: 'Ana', confirmed: false, saved: false },
    { field: 'email', value: 'ana@example.com', confirmed: true, saved: true },
    { field: 'callback_number', value: '+15550001234', confirmed: true, saved: false },
  ];

  it('her comeback after a transfer nobody took: its lines after the first part, then how it ended', () => {
    const at = '2026-12-29T17:00:00.000Z';
    const { container } = render(
      <SeriConversation
        detail={{
          seri: {
            turns: [{ who: 'seri', text: 'Let me put you through.' }],
            ended: { action: 'transfer_to_agent' },
            back: { turns: [{ who: 'seri', text: 'Sorry, nobody is free.' }, { who: 'lead', text: 'Tuesday at 10.' }], ended: { action: 'book_callback', at } },
          },
        }}
      />
    );
    expect([...container.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'SeriLet me put you through.',
      'Put through to a person',
      'Nobody took it - back with Seri',
      'SeriSorry, nobody is free.',
      'LeadTuesday at 10.',
      `Booked a call back: ${formatDay(new Date(at))} ${formatTime(new Date(at))}`,
    ]);
  });

  it('what she heard, open under the closed conversation: each detail, read back and saved where so, a number as a number', () => {
    const { container } = render(<SeriConversation detail={{ seri: { turns: turns.slice(0, 1), ended: null, heard } }} />);
    const section = screen.getByRole('region', { name: 'What Seri heard' });
    expect(section.closest('details')).toBeNull();
    expect(container.querySelector('details')!.open).toBe(false);
    expect([...section.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])).toEqual([
      ['First name', 'Ana'],
      ['Email', 'ana@example.com · read back · saved'],
      ['Number', '(555) 000-1234 · read back'],
    ]);
  });

  it('what she heard, with nothing said: the details alone', () => {
    const { container } = render(<SeriConversation detail={{ seri: { turns: [], ended: null, heard } }} />);
    expect(container.querySelector('details')).toBeNull();
    expect(screen.getByRole('region', { name: 'What Seri heard' })).toBeDefined();
  });

  it('nothing heard: no section', () => {
    render(<SeriConversation detail={{ seri: { turns, ended: null } }} />);
    expect(screen.queryByRole('region', { name: 'What Seri heard' })).toBeNull();
  });

  it('the caller by the name given - a list customer\'s', () => {
    const { container } = render(<SeriConversation detail={{ seri: { turns: turns.slice(1, 2), ended: null } }} callerName="Cal" />);
    expect(container.querySelector('li')!.textContent).toBe("CalYes. I'm driving, call me Monday at 3.");
  });

  it.each([
    [{ confirmed: true, saved: true }, 'read back · saved'],
    [{ confirmed: true, saved: false }, 'read back'],
    [{ confirmed: false, saved: true }, 'saved'],
    [{ confirmed: false, saved: false }, null],
  ])('marks %j: %s', (h, words) => {
    expect(heardMarks(h)).toBe(words);
  });
});

describe('how her part ended, in words', () => {
  it.each([
    [{ action: 'transfer_to_agent' }, 'Put through to a person'],
    [{ action: 'send_link' }, 'Texted the link'],
    [{ action: 'opt_out' }, 'Asked not to be called - number blocked'],
    [{ action: 'end_call', reason: 'not_interested' }, 'Ended - not interested'],
    [{ action: 'end_call', reason: 'wrong_person' }, 'Ended - wrong person'],
    [{ action: 'end_call', reason: 'emergency' }, 'Ended - told to call 911'],
    [{ action: 'end_call', reason: 'no_response' }, 'Ended - no response'],
    [{ action: 'end_call', reason: 'time_limit' }, 'Ended - three minutes up'],
    [{ action: 'end_call', reason: 'other' }, 'Ended'],
    [{ action: 'fallback', why: 'twilio_failed' }, 'Seri stopped - the call did not finish with her'],
  ])('%j reads "%s"', (ended, words) => {
    expect(seriEndedText(ended)).toBe(words);
  });

  it('none, or one it does not know: nothing', () => {
    expect(seriEndedText(null)).toBeNull();
    expect(seriEndedText({ action: 'something_new' })).toBeNull();
  });
});
