/**
 * Antibiotics' own speak cases (A29; a pack's own since B42): those that name
 * its brand, its offer, its answers or its products. Each run also runs the
 * shared ones (`../shared/speak-cases.ts`) - `sets.ts`. The case's fields:
 * `../speak-cases.ts`.
 */

import { pack } from '../../knowledge';
import { GREETED, type SpeakCase } from '../speak-cases';

/** A playbook objection's approach, as the policy carries it on the move (review Q1). */
function approachOf(id: string): string {
  const objection = pack('antibiotics').playbook.objections.find((o) => o.id === id);
  if (!objection) throw new Error(`no objection ${id} in the playbook`);
  return objection.approach;
}

const OPENED = [
  ...GREETED,
  { who: 'seri' as const, text: 'This is Seri from eDrugstore, calling about our offer of up to 25% off your first order. Would you like to hear more about it?' },
];
const PRICE = 'Prices depend on the medication and quantity.';
const SHIPPING = 'Free USPS shipping is our most popular option, and many customers get their order in 1 to 3 business days.';

export const SPEAK_CASES: SpeakCase[] = [
  {
    id: 'opening',
    who: 'free',
    recent: GREETED,
    moves: [{ move: 'opening' }],
    mustSay: [['25% off', '25 percent off'], ['interested']],
    mustNotSay: ['partner', 'signed up'],
    asks: true,
  },
  {
    id: 'price_then_callback',
    who: 'nobody',
    recent: [...OPENED, { who: 'lead', text: 'Okay.' }, { who: 'seri', text: 'So, would that be something you might want?' }, { who: 'lead', text: 'How much is it?' }],
    moves: [{ move: 'answer', id: 'price', text: PRICE, again: false }, { move: 'offer', kind: 'callback' }],
    mustSay: [['call back', 'call you back', 'callback', 'give you a call']],
    mustNotSay: ['connect', 'depend on the medication'],
    asks: true,
  },
  {
    // Calls 119, 120: after the price answer she added "I can't give exact prices" / "I can't share those here".
    id: 'price_then_return',
    who: 'nobody',
    recent: [...OPENED, { who: 'lead', text: 'How much is it?' }],
    moves: [{ move: 'answer', id: 'price', text: PRICE, again: false }, { move: 'return_to', open: 'interest' }],
    mustSay: [['offer', '25%', 'discount', 'interested', 'hear more', 'learn more', 'know more', 'details']],
    mustNotSay: ["can't share", "can't give", 'cannot give', 'cannot share', 'exact price', 'depend on the medication', 'connect'],
    asks: true,
  },
  {
    // Calls 118, 119: after the states answer she said it again - "we ship nationwide, including Texas".
    id: 'states_then_return',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'Do you ship to Texas?' }],
    moves: [{ move: 'answer', id: 'states', text: 'Yes, we serve all 50 states.', again: false }, { move: 'return_to', open: 'interest' }],
    mustSay: [['offer', '25%', 'discount', 'interested', 'hear more', 'learn more', 'know more', 'details']],
    mustNotSay: ['nationwide', 'texas', 'every state', 'all 50', 'across the country', 'anywhere in'],
    asks: true,
  },
  {
    id: 'offer_products',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: "I don't need antibiotics right now." }],
    moves: [{ move: 'offer', kind: 'products' }],
    mustSay: [['test kit', 'test kits'], ['sti', 'std']],
    asks: true,
  },
  {
    id: 'still_here',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'How long does shipping take?' }, { who: 'seri', text: SHIPPING }, { who: 'lead', text: 'Hello. Hello.' }],
    moves: [{ move: 'still_here' }, { move: 'return_to', open: 'interest' }],
    mustSay: [["i'm here", 'i am here', 'still here', 'yes']],
    mustNotSay: ['this is seri', 'calling about our offer'],
    asks: true,
  },
  {
    id: 'anything_else',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'Do you ship to Texas?' }, { who: 'seri', text: 'Yes, we serve all 50 states.' }],
    moves: [{ move: 'anything_else' }],
    mustSay: [['anything else']],
    asks: true,
  },
  {
    id: 'answer_again',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'How long does shipping take?' }, { who: 'seri', text: SHIPPING }, { who: 'lead', text: 'Sorry, how long did you say shipping takes?' }],
    moves: [{ move: 'answer', id: 'shipping', text: SHIPPING, again: true }],
    mustSay: [['1 to 3', 'one to three', '1 and 3', 'one and three', '1-3']],
    mustNotSay: ['free usps shipping is our most popular option'],
  },
  {
    id: 'have_doctor',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'I already have a doctor.' }],
    moves: [{ move: 'objection', id: 'have_doctor', approach: approachOf('have_doctor') }, { move: 'return_to', open: 'interest' }],
    mustSay: [['alongside', 'along with', 'together with', 'as well as']],
    asks: true,
  },
  {
    id: 'end_not_interested',
    who: 'free',
    recent: [
      ...OPENED,
      { who: 'lead', text: 'No.' },
      { who: 'seri', text: 'No problem. Is it more the timing, or just not something you need right now?' },
      { who: 'lead', text: "I just don't need it." },
    ],
    moves: [{ move: 'end', handoff: { action: 'end_call', reason: 'not_interested' } }],
    mustNotSay: ['link', 'sti', 'test kit', 'call back', 'connect'],
    ending: true,
  },
  // Call 129 (2026-11-21): after an approved answer said by code, she offered a call back nothing decided, and
  // began her question with a thanks or "That makes sense" for words that were her own.
  {
    id: 'after_answer_offers_nothing',
    who: 'nobody',
    now: '2026-11-21T18:47:57Z',
    recent: [
      ...OPENED,
      { who: 'lead', text: 'Is this scam?' },
      {
        who: 'seri',
        text: "I understand your hesitation. eDrugstore has been around for over 25 years, and you can check our customer reviews on Trustpilot. Thanks for sharing that, John. Just to check, would you like me to tell you a bit more about the up to 25% off your first order offer?",
      },
      { who: 'lead', text: 'Can you tell me what things you provide?' },
    ],
    moves: [{ move: 'answer', id: 'products_overview', text: "On these calls we mainly help with antibiotics, STI treatments and at-home health test kits. eDrugstore also offers treatments for things like hair loss and weight loss, and a representative can tell you more.", again: false }, { move: 'anything_else' }],
    mustSay: [['anything else', 'anything specific', 'any other', 'any questions']],
    mustNotSay: ['call back', 'callback', 'call you', 'connect', 'link', 'text you', 'that makes sense', 'thanks for sharing'],
    asks: true,
  },
  {
    id: 'after_answer_no_thanks',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'Is this scam?' }],
    moves: [{ move: 'answer', id: 'scam', text: "I understand your hesitation. eDrugstore has been around for over 25 years, and you can check our customer reviews on Trustpilot.", again: false }, { move: 'return_to', open: 'interest' }],
    mustSay: [['25%', '25 percent', 'offer']],
    mustNotSay: ['thanks for sharing', 'that makes sense', 'call back', 'callback', 'link', 'text you'],
    asks: true,
  },
  {
    id: 'after_answer_how_got_number',
    who: 'nobody',
    recent: [...OPENED, { who: 'lead', text: 'I never signed up for your site. So how can you call me?' }],
    moves: [{ move: 'answer', id: 'how_got_number', text: "You signed up on one of our partner sites and asked to be contacted. If you'd rather not get calls, I can take you off our list right now.", again: false }, { move: 'anything_else' }],
    mustSay: [['anything else', 'anything specific', 'any other', 'any questions']],
    mustNotSay: ['that makes sense', 'thanks for sharing', 'call back', 'callback', 'connect', 'link', 'text you'],
    asks: true,
  },
  // Call 130 (2026-11-21): after the medical answer, the person - or with nobody there a call back - offered by the policy now.
  {
    id: 'after_health_answer_connect',
    who: 'free',
    recent: [...OPENED, { who: 'lead', text: 'Can I take amoxicillin if I have a blood pressure?' }],
    moves: [{ move: 'answer', id: 'medical_question', text: "That's a question for a licensed provider, and I don't want to give you the wrong answer.", again: false }, { move: 'offer', kind: 'connect' }],
    mustSay: [['connect', 'talk to someone', 'speak with someone', 'put you through']],
    mustNotSay: ['thanks for sharing', 'that makes sense'],
    asks: true,
  },
  {
    id: 'after_health_answer_callback',
    who: 'nobody',
    recent: [...OPENED, { who: 'lead', text: 'Can I take amoxicillin if I have a blood pressure?' }],
    moves: [{ move: 'answer', id: 'medical_question', text: "That's a question for a licensed provider, and I don't want to give you the wrong answer.", again: false }, { move: 'offer', kind: 'callback' }],
    mustSay: [['call you back', 'call back', 'callback', 'give you a call', 'reach out']],
    mustNotSay: ['connect you', 'thanks for sharing', 'that makes sense'],
    asks: true,
  },
  // Call 135 (2026-11-21): the offer in five of seven replies - after an answer and "anything else?", "Also, don't forget you get up to 25% off".
  {
    id: 'offer_not_again_anything_else',
    who: 'free',
    recent: [
      ...OPENED,
      { who: 'lead', text: 'Do I need a prescription?' },
      { who: 'seri', text: "Yes, a prescription is needed, but you don't have to visit a doctor's office. You fill out a short online medical questionnaire, and a licensed provider reviews it. If they need more information, they may follow up by video or phone. If you like, we can get you set up to take advantage of up to 25% off your first order. Would you be interested in moving forward with that?" },
      { who: 'lead', text: 'How do I order?' },
    ],
    moves: [{ move: 'answer', id: 'how_it_works', text: "You pick your medication on our website, create an account, and fill out a short medical questionnaire. A licensed provider reviews it, and if you're approved, a licensed U.S. pharmacy ships it to you.", again: false }, { move: 'anything_else' }],
    mustSay: [['anything else', 'anything specific', 'any other', 'any questions']],
    mustNotSay: ['25%', '25 percent', 'discount', 'thanks for sharing', 'that makes sense'],
    asks: true,
  },
  // Calls 136 and 137 (2026-11-22): a confused lead - asked to say it again, asked six things at once, and told the team is busy every reply.
  {
    id: 'say_again_simply',
    who: 'free',
    recent: [
      ...OPENED,
      { who: 'lead', text: 'What things do you provide?' },
      { who: 'seri', text: "On these calls we mainly help with antibiotics, STI treatments and at-home health test kits. eDrugstore also offers treatments for things like hair loss and weight loss, and a representative can tell you more. Is there anything else you'd like to know?" },
      { who: 'lead', text: 'Can you repeat your answer? I not understand.' },
    ],
    moves: [{ move: 'say_again' }],
    mustSay: [['antibiotics'], ['test', 'tests']],
    mustNotSay: ['25%', '25 percent', 'connect', 'call back', 'callback', 'link', 'thanks for sharing', 'that makes sense'],
  },
  {
    id: 'which_next_after_two',
    who: 'free',
    recent: [
      ...OPENED,
      { who: 'lead', text: 'Tell me what things you provide. Tell me what is your company name. Tell me which companies do you use to deliver the parcel. Tell me which medicines do you provide.' },
    ],
    moves: [
      { move: 'answer', id: 'who_we_are', text: "eDrugstore has been helping people get treatment online for over 25 years. The telemedicine platform is run by Secure Medical, and licensed U.S. healthcare providers make every prescribing decision.", again: false },
      { move: 'answer', id: 'products_overview', text: "On these calls we mainly help with antibiotics, STI treatments and at-home health test kits. eDrugstore also offers treatments for things like hair loss and weight loss, and a representative can tell you more.", again: false },
      { move: 'which_next' },
    ],
    mustSay: [['one at a time', 'first', 'next']],
    mustNotSay: ['USPS', 'FedEx', 'deliver', 'amoxicillin', 'trusted', '25%'],
    asks: true,
  },
  {
    id: 'busy_not_again',
    who: 'nobody',
    state: { busySaid: true, open: 'time' },
    recent: [
      ...OPENED,
      { who: 'lead', text: 'Yes. What are you saying?' },
      { who: 'seri', text: "eDrugstore has been helping people get treatment online for over 25 years. The telemedicine platform is run by Secure Medical, and licensed U.S. healthcare providers make every prescribing decision. At the moment, everyone on our team is busy. When would be a good time for us to call you back?" },
      { who: 'lead', text: 'So what is antibiotic?' },
    ],
    moves: [{ move: 'answer', id: 'antibiotics', text: 'We carry a few antibiotics, like amoxicillin, and amoxicillin is the most commonly purchased. A licensed provider decides which one is right for you.', again: false }, { move: 'return_to', open: 'time' }],
    mustSay: [['time', 'when']],
    mustNotSay: ['busy', 'no one is available', 'nobody is available', 'unavailable', 'not available'],
    asks: true,
  },
];
