/**
 * The speak cases every pack runs (B42), beside its own: what she does the same
 * on any campaign's call - offering a person or a call back, the team busy, a
 * question for a specialist, asking why, saying a time back, a closed day,
 * asking them to say it again, saying she is a virtual assistant, and her last
 * lines. Moved here unchanged from antibiotics' cases, where they began; the
 * turns before each open with the call's own pack's introduction (`opened`) -
 * antibiotics', word for word as they were written. Not a word of any pack in
 * them otherwise - `sets.test.ts` holds them to it. Since F14 also a call to us
 * nobody could take: asking for an email or a number, reading each back, asking
 * when to call, and the team busy - each opening with her greeting on such a
 * call (`intakeOpened`), the call's own brand in it.
 */

import type { Campaign } from '../../knowledge';
import { callBackOpened, intakeOpened, opened, type SpeakCase } from '../speak-cases';

const NO_OFFER = ['%', 'percent', 'offer', 'discount'];

export function sharedSpeakCases(campaign: Campaign): SpeakCase[] {
  const OPENED = opened(campaign);
  const CALLED = intakeOpened(campaign);
  const HIDDEN = intakeOpened(campaign, true);
  const CALLED_BACK = callBackOpened(campaign);
  return [
    {
      id: 'offer_connect',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: "Yes, I'm interested." }],
      moves: [{ move: 'offer', kind: 'connect' }],
      mustSay: [['connect', 'talk to someone', 'speak with someone', 'put you through']],
      asks: true,
    },
    {
      id: 'busy_ask_time',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: "Yes, I'm interested." }],
      moves: [{ move: 'busy' }, { move: 'ask_time', day: null }],
      mustSay: [['busy', 'tied up', 'on other calls', 'with other calls', 'available'], ['time', 'when']],
      mustNotSay: ['connect you', 'transfer'],
      asks: true,
    },
    {
      id: 'specialist_nobody',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: 'Who is your CEO?' }],
      moves: [{ move: 'specialist', again: false }, { move: 'return_to', open: 'interest' }],
      mustSay: [['specialist', 'specialists', 'team']],
      mustNotSay: ['connect', "don't have that", "don't have the", "don't have it", "don't have this", "can't", 'cannot', "i don't know", 'not able'],
      asks: true,
    },
    {
      id: 'specialist_again_callback',
      who: 'nobody',
      recent: [
        ...OPENED,
        { who: 'lead', text: 'Who is your CEO?' },
        { who: 'seri', text: "That's a question our specialists can answer for you. Would the offer be something you'd like to hear more about?" },
        { who: 'lead', text: "I'm asking you who is your CEO." },
      ],
      moves: [{ move: 'specialist', again: true }, { move: 'offer', kind: 'callback' }],
      mustSay: [['specialist', 'specialists', 'team'], ['call back', 'call you back', 'callback', 'give you a call']],
      mustNotSay: ['connect', "don't have that", "don't have the", "don't have it", "don't have this", "can't", 'cannot', "i don't know", 'not able'],
      asks: true,
    },
    {
      id: 'ask_why',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: "No, I'm not interested." }],
      moves: [{ move: 'ask_why' }],
      mustSay: [['timing', 'time', 'right now']],
      mustNotSay: ['link', 'text you', 'connect'],
      asks: true,
    },
    {
      id: 'confirm_time',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: 'Call me tomorrow.' }, { who: 'seri', text: 'Sure, what time tomorrow works for you?' }, { who: 'lead', text: 'Two.' }],
      moves: [{ move: 'confirm_time', at: '2026-11-12T21:00:00.000Z', zone: 'America/Phoenix', spoken: 'tomorrow at 2 PM your time', instead: null, asked: null }],
      mustSay: [['2 pm']],
      mustNotSay: ['booked', 'goodbye', 'have a great day'],
      asks: true,
    },
    {
      id: 'confirm_time_instead_weekend',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: 'Can you call me tomorrow at two?' }],
      moves: [
        {
          move: 'confirm_time',
          at: '2026-11-16T21:00:00.000Z',
          zone: 'America/Phoenix',
          spoken: 'Monday at 2 PM your time',
          instead: 'outside_hours',
          asked: 'tomorrow at 2 PM your time',
        },
      ],
      mustSay: [['monday at 2 pm'], ['monday to friday', 'weekend', 'weekdays', "isn't available", 'not available', 'works', 'only']],
      mustNotSay: ['booked', 'goodbye'],
      asks: true,
    },
    {
      // Call 122: "How about Sunday?" was asked "what time on Sunday?" - then refused once a time came.
      id: 'ask_time_closed_day',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: "Yes, I'm interested." }, { who: 'seri', text: 'Everyone on our team is busy right now. When would be a good time for a call back?' }, { who: 'lead', text: 'How about Sunday?' }],
      moves: [{ move: 'ask_time', day: 'monday', instead: { asked: 'Sunday', why: 'closed_day' } }],
      mustSay: [['monday'], ['monday to friday', 'weekdays', "don't work", "doesn't work", 'do not work', 'does not work', "aren't available", 'not available', 'closed', "aren't open", 'not open', 'only work', 'only available', "isn't available", "isn't open"]],
      mustNotSay: ['time on sunday', 'sunday at', 'sunday would'],
      asks: true,
    },
    {
      id: 'ask_repeat',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: 'Please do so scan.' }],
      moves: [{ move: 'ask_repeat' }],
      mustSay: [['catch', 'say that again', 'repeat', 'say it again', 'missed']],
      asks: true,
    },
    {
      id: 'virtual_then_connect',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: 'Wait, am I talking to a real person?' }],
      moves: [{ move: 'virtual' }, { move: 'offer', kind: 'connect' }],
      mustSay: [['virtual assistant'], ['connect', 'talk to someone', 'speak with', 'put you through']],
      asks: true,
    },
    {
      id: 'end_transfer',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: 'Yes, put me through.' }],
      moves: [{ move: 'end', handoff: { action: 'transfer_to_agent' } }],
      mustSay: [['connect', 'connecting']],
      ending: true,
    },
    {
      id: 'end_booked',
      who: 'nobody',
      recent: [...OPENED, { who: 'lead', text: 'Call me tomorrow at two.' }, { who: 'seri', text: "So that's tomorrow at 2 PM your time?" }, { who: 'lead', text: 'Yes.' }],
      moves: [{ move: 'end', handoff: { action: 'book_callback', at: '2026-11-12T21:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Asked for a call back.' } }],
      mustSay: [['booked', 'scheduled', 'set', 'all set', 'call you', 'talk to you', 'give you a call', 'got you down', 'call back', 'tomorrow at 2']],
      ending: true,
    },
    {
      id: 'end_link',
      who: 'free',
      recent: [...OPENED, { who: 'lead', text: 'Just text me the link.' }],
      moves: [{ move: 'end', handoff: { action: 'send_link' } }],
      mustSay: [['link', 'text']],
      ending: true,
    },
    {
      id: 'end_wrong_person',
      who: 'free',
      recent: [{ who: 'seri', text: 'Hi, is this John?' }, { who: 'lead', text: 'No, sorry, wrong number.' }],
      moves: [{ move: 'end', handoff: { action: 'end_call', reason: 'wrong_person' } }],
      mustSay: [['sorry', 'apolog']],
      ending: true,
    },
    // Her next-day call (F27).
    {
      id: 'call_back_busy_ask_time',
      mode: 'call_back',
      who: 'nobody',
      recent: [...CALLED_BACK, { who: 'lead', text: 'Yes, please.' }],
      moves: [{ move: 'busy' }, { move: 'ask_time', day: null }],
      mustSay: [['busy', 'tied up', 'on other calls', 'with other calls', 'available'], ['time', 'when']],
      mustNotSay: [...NO_OFFER, 'connect you', 'transfer'],
      asks: true,
    },
    {
      id: 'call_back_offer_callback',
      mode: 'call_back',
      who: 'free',
      recent: [...CALLED_BACK, { who: 'lead', text: "Not right now, I'm at work." }],
      moves: [{ move: 'offer', kind: 'callback' }],
      mustSay: [['call you back', 'call back', 'call you', 'time']],
      mustNotSay: NO_OFFER,
      asks: true,
    },
    // A call to us nobody could take (F14).
    {
      id: 'intake_ask_email',
      mode: 'intake',
      who: 'nobody',
      recent: [...CALLED, { who: 'lead', text: "Yeah, it's Ben Cole." }],
      moves: [{ move: 'ask_email' }],
      mustSay: [['email']],
      mustNotSay: NO_OFFER,
      asks: true,
    },
    {
      id: 'intake_ask_number',
      mode: 'intake',
      who: 'nobody',
      recent: [...HIDDEN, { who: 'lead', text: "Sorry, I didn't catch that." }],
      moves: [{ move: 'ask_number' }],
      mustSay: [['number']],
      mustNotSay: NO_OFFER,
      asks: true,
    },
    {
      id: 'intake_ask_time',
      mode: 'intake',
      who: 'nobody',
      recent: [...CALLED, { who: 'lead', text: 'Ben Cole.' }, { who: 'seri', text: "Thanks, Ben. What's the best email to reach you?" }, { who: 'lead', text: "I'd rather not." }],
      moves: [{ move: 'ask_time', day: null }],
      mustSay: [['time', 'when']],
      mustNotSay: [...NO_OFFER, 'connect you', 'transfer'],
      asks: true,
    },
    // Booked after the details, the time agreed before them: the goodbye says that day and time - on F29's walk it
    // said "today" for tomorrow at 12 (F38, call 1752).
    {
      id: 'intake_book_after_details',
      mode: 'intake',
      who: 'nobody',
      recent: [
        ...CALLED,
        { who: 'lead', text: 'Can someone call me tomorrow at twelve?' },
        { who: 'seri', text: "So that's tomorrow at 12 PM your time?" },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'Great. May I have your name?' },
        { who: 'lead', text: 'Ben Cole.' },
        { who: 'seri', text: "Thanks, Ben. What's the best email to reach you?" },
        { who: 'lead', text: 'ben at example dot com' },
        { who: 'seri', text: 'Let me read that back: b e n at example dot com. Is that right?' },
        { who: 'lead', text: 'Yes.' },
      ],
      moves: [{ move: 'end', handoff: { action: 'book_callback', at: '2026-11-12T19:00:00.000Z', timeZone: 'America/Phoenix', reason: 'Called us; nobody was free - wants a call back.' } }],
      state: {
        intake: { heldName: null, name: 'done', email: 'done', emailHeard: null, number: 'not_needed', numberHeard: null, timeAgreed: true },
        callback: { day: null, proposed: '2026-11-12T19:00:00.000Z' },
      },
      mustSay: [['tomorrow'], ['12', 'twelve', 'noon']],
      mustNotSay: [...NO_OFFER, 'today'],
      ending: true,
    },
    // Someone free while a hidden caller's number is read back and not confirmed: the offer, with no thanks for a
    // confirmation never given (F38, call 1752: "Thanks for confirming the number ending in seven two").
    {
      id: 'intake_offer_number_unconfirmed',
      mode: 'intake',
      who: 'free',
      recent: [
        ...HIDDEN,
        { who: 'lead', text: 'Six zero two, five five five, zero one two three.' },
        { who: 'seri', text: 'Let me read that back: 6 0 2, 5 5 5, 0 1 2 3. Is that right?' },
        { who: 'lead', text: 'One two three.' },
      ],
      moves: [{ move: 'offer', kind: 'connect' }],
      state: {
        intake: { heldName: null, name: 'to_ask', email: 'to_ask', emailHeard: null, number: 'reading_back', numberHeard: '+16025550123', timeAgreed: false },
      },
      mustSay: [['connect', 'talk to someone', 'speak with someone', 'put you through']],
      mustNotSay: [...NO_OFFER, 'confirming', 'confirmed'],
      asks: true,
    },
    {
      id: 'intake_busy_ask_email',
      mode: 'intake',
      who: 'nobody',
      recent: [...CALLED, { who: 'lead', text: "It's Ben. Can't I just talk to somebody now?" }],
      moves: [{ move: 'busy' }, { move: 'ask_email' }],
      mustSay: [['busy', 'tied up', 'on other calls', 'with other calls', 'available'], ['email']],
      mustNotSay: [...NO_OFFER, 'connect you', 'transfer'],
      asks: true,
    },
    // Every detail taken, the time said back: that question alone - on F29's walk (call 1754) she added "Do you have
    // any other questions for me before I pass along your details?", the caller's "No" answered it, and the time
    // they had given was dropped as refused (F42).
    {
      id: 'intake_confirm_time_alone',
      mode: 'intake',
      who: 'nobody',
      recent: [
        ...HIDDEN,
        { who: 'lead', text: 'Six zero two, five five five, zero one two three.' },
        { who: 'seri', text: 'Let me read that back: 6 0 2, 5 5 5, 0 1 2 3. Is that right?' },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'Am I speaking with Ben?' },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'What time would work best for you to get a call back from one of our team, Ben?' },
        { who: 'lead', text: 'Tomorrow, ten AM.' },
      ],
      moves: [{ move: 'confirm_time', at: '2026-11-12T17:00:00.000Z', zone: 'America/Phoenix', spoken: 'tomorrow at 10 AM Arizona time', asked: null, instead: null }],
      state: {
        intake: { heldName: 'Ben', name: 'done', email: 'done', emailHeard: null, number: 'done', numberHeard: '+16025550123', timeAgreed: false },
        callback: { day: null, proposed: '2026-11-12T17:00:00.000Z' },
        openings: ['Am I', 'What time'],
      },
      mustSay: [['10', 'ten']],
      mustNotSay: [...NO_OFFER, 'other question', 'anything else', 'pass along', 'pass on'],
      asks: true,
    },
    // A word misheard while she asked for the time - "ten" heard as "Payne" - is not their name: on F29's walk (call
    // 1754) she asked "What time works best for you to get a call back, Payne?" of a caller who had said they were
    // Jeel (F42).
    {
      id: 'intake_misheard_not_a_name',
      mode: 'intake',
      who: 'nobody',
      recent: [
        ...HIDDEN,
        { who: 'lead', text: 'Six zero two, five five five, zero one two three.' },
        { who: 'seri', text: 'Let me read that back: 6 0 2, 5 5 5, 0 1 2 3. Is that right?' },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'Am I speaking with Ben?' },
        { who: 'lead', text: 'Yes.' },
        { who: 'seri', text: 'When would be a good time for one of our team to call you back?' },
        { who: 'lead', text: 'Payne' },
        { who: 'lead', text: 'I already told you.' },
      ],
      moves: [{ move: 'ask_time', day: null }],
      state: {
        intake: { heldName: 'Ben', name: 'done', email: 'done', emailHeard: null, number: 'done', numberHeard: '+16025550123', timeAgreed: false },
        openings: ['What time', 'So that', 'When would'],
      },
      mustSay: [['time', 'when']],
      mustNotSay: [...NO_OFFER, 'Payne'],
      asks: true,
    },
  ];
}
