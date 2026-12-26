export type Role = 'superadmin' | 'agent';

/**
 * Why "Taking calls" is as it is now - `missed_transfer` and `missed_ring`: the
 * server turned it off after a transfer (T15c) or a call to us (F06) was let ring out.
 */
export type TakingCallsWhy = 'by_hand' | 'sign_in' | 'sign_out' | 'missed_transfer' | 'missed_ring';

/** Mirrors PublicUser in backend/src/api/users/types.ts. */
export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  /** The "Taking calls" switch - T10, AUTO-CALL-TRANSFER.md "Who is free". */
  takingCalls: boolean;
  /** Why it is as it is now; null for a switch never set. */
  takingCallsWhy: TakingCallsWhy | null;
}
