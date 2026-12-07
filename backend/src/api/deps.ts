import type { ActivityEntry } from '../core/activity';
import type { TwilioSettings } from '../twilio-settings';
import type { UserStore } from './users/types';

export interface AppDeps {
  users: UserStore;
  jwtSecret: string;
  /** Set the Secure flag on the session cookie. True in production (HTTPS). */
  secureCookies: boolean;
  /** Browser calling's settings, or null when calling is not set up - TWILIO.md. */
  twilio: TwilioSettings | null;
  /**
   * Automated calls are on: `AUTO_CALLS=on` and calling set up - AUTO-CALLS.md.
   * Off, the "Taking calls" switch is neither shown nor accepted.
   */
  autoCalls: boolean;
  /**
   * OpenAI's key, for Seri - AI-AGENT.md section 7. With automated calls on,
   * an answered call goes to her when its bucket's calls are on - the one
   * switch, hers too since B58 - and this is set; empty or missing, never (A13).
   */
  openAiKey?: string;
  /**
   * This server sends texts: `EZT_SEND_GROUP` set - ENVIRONMENT.md. Admin >
   * Configuration's Texts card says so when it is not (B32): a bucket's texts
   * switched on send nothing here.
   */
  textsSending?: boolean;
  /**
   * Writes the activity log - AUDIT.md. Sign-ins and account changes go
   * through here; the writes on a lead record themselves in their own SQL.
   */
  activity: { record: (entry: ActivityEntry) => Promise<void> };
}
