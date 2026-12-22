/**
 * The timeline's wording and ordering.
 *
 * Tested because each entry kind reads from a different `detail` shape, and a
 * wrong field renders as a blank line rather than an error - the kind of bug
 * that survives a glance at the screen.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TimelineEntry } from '../api/workspace';
import { activityText, systemText, Timeline } from './Timeline';

const at = (iso: string) => `2026-09-26T${iso}.000Z`;

const entry = (e: Partial<TimelineEntry> & Pick<TimelineEntry, 'kind'>): TimelineEntry => ({
  at: at('12:00:00'),
  author: null,
  detail: {},
  ...e,
});

describe('system events', () => {
  it('names where the lead came from', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'system', detail: { event: 'lead_received', source: 'CORE-G-27' } })]}
      />
    );
    expect(screen.getByText('Lead received from CORE-G-27')).toBeDefined();
  });

  it('copes with no source', () => {
    render(<Timeline entries={[entry({ kind: 'system', detail: { event: 'lead_received' } })]} />);
    expect(screen.getByText('Lead received')).toBeDefined();
  });

  it('shows the score, tier and status together', () => {
    render(
      <Timeline
        entries={[
          entry({ kind: 'system', detail: { event: 'scored', score: 100, tier: 'HOT', status: 'completed' } }),
        ]}
      />
    );
    expect(screen.getByText('Scored 100 · HOT · completed')).toBeDefined();
  });

  it('spells out why the questions stopped', () => {
    render(<Timeline entries={[entry({ kind: 'system', detail: { event: 'agent_took_over' } })]} />);
    // An agent seeing "took over" alone would not know the flow had stopped.
    expect(screen.getByText(/automated questions stopped/i)).toBeDefined();
  });

  it('says a phone call stopped them - the lead answered the robot\'s call, or rang us (2d)', () => {
    render(<Timeline entries={[entry({ kind: 'system', detail: { event: 'phone_took_over' } })]} />);
    expect(screen.getByText('Phone call - automated questions stopped')).toBeDefined();
  });

  it('does not blank out on an event it has never seen', () => {
    render(<Timeline entries={[entry({ kind: 'system', detail: { event: 'something_new' } })]} />);
    expect(screen.getByText('something_new')).toBeDefined();
  });
});

describe('arrivals, and the bucket on each marker (B12)', () => {
  const arrived = (more: Record<string, unknown>) => systemText({ event: 'arrived', bucket: 'Antibiotics', source: 'API', ...more });

  it('names the bucket and the source of a new arrival - the questions that follow say the rest', () => {
    expect(arrived({ result: 'started' })).toBe('Arrived in Antibiotics · API');
    expect(arrived({ result: 'started', source: null })).toBe('Arrived in Antibiotics');
    // A stranger who rang a pay-per-call number (E05).
    expect(arrived({ result: 'started', source: 'pay_per_call' })).toBe('Called in · pay per call · Antibiotics');
  });

  it('says a held person was active elsewhere, and where', () => {
    expect(arrived({ bucket: 'Weight loss', result: 'held', activeIn: 'Antibiotics' })).toBe('Arrived in Weight loss · API · held - active in Antibiotics');
    expect(arrived({ result: 'held', activeIn: null })).toBe('Arrived in Antibiotics · API · held');
  });

  it('words an arrival that started nothing plainly', () => {
    expect(arrived({ result: 'blocked' })).toBe('Arrived in Antibiotics · API · number blocked');
    expect(arrived({ result: 'wrong_number' })).toBe('Arrived in Antibiotics · API · closed as wrong number');
    expect(arrived({ result: 'mid_flow' })).toBe('Arrived in Antibiotics · API · already answering');
  });

  it('names a marker\'s bucket when the server sends one - a person in more than one', () => {
    expect(systemText({ event: 'scored', score: 60, tier: 'WARM', status: 'completed', bucket: 'Weight loss' })).toBe('Scored 60 · WARM · completed · Weight loss');
    expect(systemText({ event: 'agent_took_over', bucket: 'Antibiotics' })).toBe('Agent took over - automated questions stopped · Antibiotics');
    expect(systemText({ event: 'phone_took_over', bucket: 'Antibiotics' })).toBe('Phone call - automated questions stopped · Antibiotics');
    expect(systemText({ event: 'conversation_expired', bucket: 'Antibiotics' })).toBe('Conversation expired · Antibiotics');
  });

  it('and not when it sends none - a person in one bucket reads as before', () => {
    expect(systemText({ event: 'conversation_expired', bucket: null })).toBe('Conversation expired');
    expect(systemText({ event: 'scored', score: 60, tier: 'WARM', status: 'completed' })).toBe('Scored 60 · WARM · completed');
  });

  it('shows an arrival in the list', () => {
    render(<Timeline entries={[entry({ kind: 'system', detail: { event: 'arrived', bucket: 'Antibiotics', source: 'API', result: 'started' } })]} />);
    expect(screen.getByText('Arrived in Antibiotics · API')).toBeDefined();
  });
});

describe('messages', () => {
  it('shows an inbound reply as the lead typed it', () => {
    render(<Timeline entries={[entry({ kind: 'inbound', detail: { body: 'today please' } })]} />);
    expect(screen.getByText('today please')).toBeDefined();
  });

  it('names the agent on a manual message', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'agent_sms', author: 'Rae Whitfield', detail: { body: 'Is now a good time?' } })]}
      />
    );
    expect(screen.getByText('Is now a good time?')).toBeDefined();
    expect(screen.getByText('Rae Whitfield')).toBeDefined();
  });

  it('flags a failed delivery', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'sms', detail: { body: 'Question 2 of 3', deliveryStatus: 'failed' } })]}
      />
    );
    // A message that never arrived explains a silence that otherwise looks
    // like the lead ignoring us.
    expect(screen.getByText('Delivery failed')).toBeDefined();
  });

  it('says nothing about delivery when it went out fine', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'sms', detail: { body: 'Question 2 of 3', deliveryStatus: 'sent' } })]}
      />
    );
    expect(screen.queryByText('Delivery failed')).toBeNull();
  });

  it("flags an agent's own text that EZ Texting refused, not only ours", () => {
    render(
      <Timeline
        entries={[
          entry({ kind: 'agent_sms', author: 'Rae Whitfield', detail: { body: 'Call me back?', deliveryStatus: 'failed' } }),
        ]}
      />
    );
    expect(screen.getByText('Delivery failed')).toBeDefined();
  });

  it("says nothing about an agent's text that went out", () => {
    render(
      <Timeline
        entries={[entry({ kind: 'agent_sms', author: 'Rae Whitfield', detail: { body: 'Call me back?', deliveryStatus: 'sent' } })]}
      />
    );
    expect(screen.queryByText('Delivery failed')).toBeNull();
  });
});

describe('calls', () => {
  // The outcomes are the ones the server records from Twilio - core/calls.ts.
  it.each([
    ['answered', 134, 'Outbound call · answered · 2:14'],
    ['answered', 34, 'Outbound call · answered · 34s'],
    ['no_answer', 0, 'Outbound call · no answer'],
    ['voicemail', 22, 'Outbound call · voicemail'],
    ['busy', 0, 'Outbound call · busy'],
    ['failed', 0, 'Outbound call · failed'],
    ['canceled', 0, 'Outbound call · cancelled'],
  ])('%s reads as it went, with a length only when answered', (outcome, durationSec, text) => {
    render(<Timeline entries={[entry({ kind: 'call', author: 'Rae', detail: { outcome, durationSec } })]} />);
    expect(screen.getByText(text)).toBeDefined();
  });

  it.each([
    ['missed', 0, 'Missed call · told we will call back'],
    ['answered', 75, 'Incoming call · answered · 1:15'],
    [null, null, 'Incoming call · ringing'],
  ])('a lead calling us, %s: says so', (outcome, durationSec, text) => {
    render(<Timeline entries={[entry({ kind: 'call', detail: { outcome, durationSec, direction: 'inbound' } })]} />);
    expect(screen.getByText(text)).toBeDefined();
  });

  it.each([
    ['answered', 40, 'Automated call · answered · 40s'],
    ['no_answer', 0, 'Automated call · no answer'],
    ['voicemail', 25, 'Automated call · voicemail'],
    [null, null, 'Automated call · in progress'],
  ])('the server\'s automated call, %s: worded as its own, never as an agent\'s (T5)', (outcome, durationSec, text) => {
    render(<Timeline entries={[entry({ kind: 'call', detail: { outcome, durationSec, direction: 'automated' } })]} />);
    expect(screen.getByText(text)).toBeDefined();
  });

  describe('the robot\'s call, by how its script ended (T21)', () => {
    const robot = (scriptResult: string | null, more: Record<string, unknown> = {}, author: string | null = null) =>
      entry({ kind: 'call', author, detail: { direction: 'automated', outcome: 'answered', durationSec: 40, scriptResult, answers: [], ...more } });

    it.each([
      ['voicemail_left', 'Automated call · voicemail left'],
      ['link_sent', 'Automated call · link sent'],
      ['not_interested', 'Automated call · not interested'],
      ['opted_out', 'Automated call · opted out'],
      ['no_response', 'Automated call · no response'],
      ['hung_up', 'Automated call · hung up'],
      ['transfer_missed', 'Automated call · said yes · nobody took it'],
    ])('%s', (scriptResult, text) => {
      render(<Timeline entries={[robot(scriptResult)]} />);
      expect(screen.getByText(text)).toBeDefined();
    });

    it('taken: who took it, and how long - named once, in the line, not again under it', () => {
      const { container } = render(<Timeline entries={[robot('transferred', { durationSec: 134 }, 'Maya Chen')]} />);
      expect(screen.getByText('Automated call · said yes · Maya Chen took it · 2:14')).toBeDefined();
      expect(container.querySelector('.timeline__author')).toBeNull();
    });

    it.each([
      ['no_answer', 'Automated call · no answer'],
      ['busy', 'Automated call · busy'],
      ['failed', 'Automated call · failed'],
      // A fax, hung up on (T18): nobody answered it either.
      ['voicemail', 'Automated call · no answer'],
    ])('never picked up, %s: Twilio\'s word for why', (outcome, text) => {
      render(<Timeline entries={[robot('unanswered', { outcome, durationSec: 0 })]} />);
      expect(screen.getByText(text)).toBeDefined();
    });

    it('no result yet: as the call itself reads (T5)', () => {
      render(<Timeline entries={[robot(null, { outcome: null, durationSec: null })]} />);
      expect(screen.getByText('Automated call · in progress')).toBeDefined();
    });

    it.each([
      [robot('not_interested', { bucket: 'Weight loss' }), 'Automated call · not interested · Weight loss'],
      [robot('transferred', { durationSec: 134, bucket: 'Antibiotics' }, 'Maya Chen'), 'Automated call · said yes · Maya Chen took it · 2:14 · Antibiotics'],
      [robot(null, { outcome: null, durationSec: null, bucket: 'Weight loss' }), 'Automated call · in progress · Weight loss'],
    ])('names its bucket at the end, when the server sends one (B16)', (call, text) => {
      render(<Timeline entries={[call]} />);
      expect(screen.getByText(text)).toBeDefined();
    });

    it('with no bucket sent - one bucket only - it reads as before', () => {
      render(<Timeline entries={[robot('not_interested', { bucket: null })]} />);
      expect(screen.getByText('Automated call · not interested')).toBeDefined();
    });

    it('a bucket on a person\'s call is never said - only the robot\'s call names one', () => {
      render(<Timeline entries={[entry({ kind: 'call', detail: { direction: 'outbound', outcome: 'answered', durationSec: 40, bucket: 'Weight loss' } })]} />);
      expect(screen.getByText('Outbound call · answered · 40s')).toBeDefined();
    });

    it('what the lead said, closed until opened', () => {
      const { container } = render(
        <Timeline entries={[robot('not_interested', { answers: [{ question: 'Q1', attempt: 1, heard: 'No.', keys: null, result: 'choice', choice: 'No' }] })]} />
      );
      const fold = container.querySelector('details');
      expect(fold?.hasAttribute('open')).toBe(false);
      expect(fold?.querySelector('summary')?.textContent).toBe('Answers');
      expect(screen.getByText('Q1 · "No." → No')).toBeDefined();
    });
  });

  it('a call with no outcome yet is in progress', () => {
    render(<Timeline entries={[entry({ kind: 'call', detail: { outcome: null, durationSec: null } })]} />);
    expect(screen.getByText('Outbound call · in progress')).toBeDefined();
  });
});

describe('callbacks and dispositions', () => {
  it.each([
    [null, 'Callback added · missed call'],
    ['done', 'Missed call returned'],
  ])('a callback the system booked for a missed call (%s) says so, not a time', (done, text) => {
    const detail = { scheduledAt: at('15:30:00'), doneAt: done ? at('15:40:00') : null, reason: 'missed_call' };
    render(<Timeline entries={[entry({ kind: 'callback', detail })]} />);
    expect(screen.getByText(text)).toBeDefined();
  });

  it('a call back Seri booked: by her, when, and her line for whoever calls (A15)', () => {
    const detail = { scheduledAt: at('15:30:00'), doneAt: null, reason: 'ai_booked', note: 'Wants to order antibiotics' };
    render(<Timeline entries={[entry({ kind: 'callback', author: null, detail })]} />);
    expect(screen.getByText(/^Callback booked by Seri for .+ · Wants to order antibiotics$/)).toBeDefined();
  });

  it('a call back Seri booked, done: completed, as any other', () => {
    const detail = { scheduledAt: at('15:30:00'), doneAt: at('15:34:00'), reason: 'ai_booked', note: 'Wants to order' };
    render(<Timeline entries={[entry({ kind: 'callback', author: null, detail })]} />);
    expect(screen.getByText(/Callback completed/)).toBeDefined();
  });

  it('says when a callback is due', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'callback', detail: { scheduledAt: at('15:30:00'), doneAt: null } })]}
      />
    );
    expect(screen.getByText(/Callback scheduled for/)).toBeDefined();
  });

  it('reads differently once it is done', () => {
    render(
      <Timeline
        entries={[entry({ kind: 'callback', detail: { scheduledAt: at('15:30:00'), doneAt: at('15:34:00') } })]}
      />
    );
    expect(screen.getByText(/Callback completed/)).toBeDefined();
  });

  it('shows a disposition in the words the agent chose', () => {
    render(<Timeline entries={[entry({ kind: 'disposition', detail: { value: 'callback_set' } })]} />);
    // Not "callback_set".
    expect(screen.getByText('Disposition: Callback set')).toBeDefined();
  });

  it('says why a lead was closed - B04', () => {
    render(<Timeline entries={[entry({ kind: 'disposition', detail: { value: 'closed', reason: 'not_interested' } })]} />);
    expect(screen.getByText('Disposition: Closed · Not interested')).toBeDefined();
  });

  it('and Closed alone for one closed before that was asked', () => {
    render(<Timeline entries={[entry({ kind: 'disposition', detail: { value: 'closed' } })]} />);
    expect(screen.getByText('Disposition: Closed')).toBeDefined();
  });
});

describe('the list', () => {
  it('says so when there is nothing yet', () => {
    render(<Timeline entries={[]} />);
    expect(screen.getByText(/Nothing has happened/)).toBeDefined();
  });

  it('keeps the order it is given', () => {
    render(
      <Timeline
        entries={[
          entry({ kind: 'system', at: at('09:00:00'), detail: { event: 'lead_received' } }),
          entry({ kind: 'inbound', at: at('09:05:00'), detail: { body: 'first reply' } }),
          entry({ kind: 'note', at: at('09:10:00'), author: 'Rae', detail: { body: 'called back' } }),
        ]}
      />
    );

    const items = screen.getAllByRole('listitem');
    // Oldest first, newest at the bottom - the brief's reading order.
    expect(items).toHaveLength(3);
    expect(items[0].textContent).toContain('Lead received');
    expect(items[2].textContent).toContain('called back');
  });

  it('separates days', () => {
    const { container } = render(
      <Timeline
        entries={[
          entry({ kind: 'inbound', at: '2026-09-25T09:00:00.000Z', detail: { body: 'day one' } }),
          entry({ kind: 'inbound', at: '2026-09-26T09:00:00.000Z', detail: { body: 'day two' } }),
        ]}
      />
    );
    // A lead worked over a week should not read as one long afternoon.
    expect(container.querySelectorAll('.timeline__day')).toHaveLength(2);
  });

  it('does not separate entries from the same day', () => {
    const { container } = render(
      <Timeline
        entries={[
          entry({ kind: 'inbound', at: at('09:00:00'), detail: { body: 'one' } }),
          entry({ kind: 'inbound', at: at('09:05:00'), detail: { body: 'two' } }),
        ]}
      />
    );
    expect(container.querySelectorAll('.timeline__day')).toHaveLength(1);
  });
});

describe('what the activity log adds - AUDIT.md', () => {
  const at = '2026-10-01T15:40:00Z';

  it.each([
    [{ action: 'lead.picked_up' }, 'Picked up the lead'],
    [{ action: 'lead.released', heldSince: '2026-10-01T15:00:00Z', forced: false }, 'Put the lead back in the queue · held 40 min'],
    [{ action: 'lead.released', heldSince: '2026-10-01T13:35:00Z', forced: false, because: 'outcome' }, 'Lead released - outcome saved · held 2 h 5 min'],
    [{ action: 'lead.released', heldSince: '2026-10-01T15:39:50Z', forced: true, subject: 'Maya Chen' }, 'Released the lead from Maya Chen · held under a minute'],
    [{ action: 'callback.reopened' }, 'Callback reopened - it had been marked done'],
    [{ action: 'sms.blocked' }, 'Text not sent - the number is on the do-not-call list'],
    [{ action: 'call.refused', reason: 'not_holder' }, 'Call not placed - the lead was not picked up'],
  ])('%j', (detail, text) => {
    expect(activityText(detail, at)).toBe(text);
  });

  it('a call back Seri booked, taken by the agent who picked the lead up (A16)', () => {
    expect(activityText({ action: 'callback.taken', scheduledAt: '2026-11-13T22:00:00Z' }, at)).toMatch(
      /^Took the callback Seri booked for .+$/
    );
  });

  it('a moved callback says where from and where to', () => {
    const text = activityText({ action: 'callback.rescheduled', from: '2026-10-01T17:00:00Z', to: '2026-10-03T17:00:00Z' }, at);
    expect(text).toMatch(/^Callback moved from .+ to .+$/);
    expect(text.split(' to ')[0]).not.toBe(text.split(' to ')[1]);
  });

  it('shows on the timeline under LOG, with who did it', () => {
    render(<Timeline entries={[entry({ kind: 'activity', author: 'Maya Chen', detail: { action: 'lead.picked_up' } })]} />);
    expect(screen.getByText('Picked up the lead')).toBeDefined();
    expect(screen.getByText('LOG')).toBeDefined();
  });
});

