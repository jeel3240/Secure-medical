/**
 * The speak step's cases (A29): a reply's moves, who is there and the turns
 * before it, and what her words must and must not hold. Marked by
 * `speak-grade.ts`; run with `npm run ai:eval:speak -- <pack>`.
 *
 * Since B42 each pack has its own (`<pack>/speak-cases.ts`), and every pack also
 * runs the shared ones (`shared/speak-cases.ts`) - what she does the same on any
 * campaign's call - with its own introduction in the turns before them
 * (`opened`). Which pack has which: `sets.ts`. A case on a call to us nobody
 * could take (`mode: 'intake'`, F14) opens with her greeting on such a call
 * (`intakeOpened`), and is run with that call's persona.
 */

import { callBackGreeting, intakeGreeting, type WhoIsThere } from '../instructions';
import type { Campaign } from '../knowledge';
import type { CallState, Move } from '../policy';
import type { SeriMode } from '../relay-messages';
import { spokenWords } from '../tone';

export interface SpeakCase {
  id: string;
  who: WhoIsThere;
  recent: { who: 'lead' | 'seri'; text: string }[];
  moves: Move[];
  /** Each group: at least one of these is said. */
  mustSay?: string[][];
  mustNotSay?: string[];
  /** Her reply ends the call: no question in it. Otherwise it may ask one, last. */
  ending?: boolean;
  /** Her reply must ask a question. */
  asks?: boolean;
  /** When the call is - Wednesday noon in Arizona if not given. */
  now?: string;
  /** The call's record, where it differs from a call just started (call 137: the team said to be busy already). */
  state?: Partial<CallState>;
  /** Why the call is hers - her own call when not given (F14). */
  mode?: SeriMode;
}

/** The greeting, and the lead saying it is them. */
export const GREETED = [{ who: 'seri' as const, text: 'Hi, is this John?' }, { who: 'lead' as const, text: 'Yes.' }];

/** Greeted, then her introduction as the lead heard it: the campaign's opening line, her tones taken out. */
export function opened(campaign: Campaign): { who: 'lead' | 'seri'; text: string }[] {
  return [...GREETED, { who: 'seri' as const, text: spokenWords(campaign.openingLine) }];
}

/** A call to us nobody could take, from a number we do not know - or a hidden one: her greeting, the call's own brand in it (F14). */
export function intakeOpened(campaign: Campaign, numberNeeded = false): { who: 'lead' | 'seri'; text: string }[] {
  return [{ who: 'seri' as const, text: intakeGreeting(campaign.brand, { firstName: null, numberNeeded }) }];
}

/** Her next-day call opened (F27): her greeting, said by Twilio - John, who called yesterday. */
export function callBackOpened(campaign: Campaign): { who: 'lead' | 'seri'; text: string }[] {
  return [{ who: 'seri' as const, text: callBackGreeting(campaign.brand, 'John', 'yesterday') }];
}
