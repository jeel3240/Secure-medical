import { useEffect, useState } from 'react';
import { getCallConfig, type CallConfig } from '../../api/calls';
import { Button } from '../../components/Button';
import { callBlockedReason, isActive } from '../../lib/call-state';
import { formatPhone } from '../../lib/format';
import { useIncomingCall } from '../../lib/incoming-call';
import { incomingOccupiesAgent, isBusy } from '../../lib/incoming-state';
import type { LeadCall } from './useLeadCall';

/**
 * The Call button in the lead header - Phase 4, TWILIO.md - and on a list
 * customer's page (E11).
 *
 * Only the button: once pressed, the call lives in the call bar at the foot of
 * the screen (`CallBar.tsx`), which stays in view while the agent reads the
 * conversation or types - Jeel's design, 2026-10-01. Until then the header
 * itself turned into the call's controls.
 *
 * Off, with the reason as a tooltip, when the number is on the do-not-call
 * list, when there is no number, when calling is not set up on the server, or
 * when the viewer has not picked the lead up - a list customer is held by
 * nobody, so anyone may call one. The server checks the same things again when
 * the call starts, so these are a courtesy, not the lock.
 */
export function CallControl({
  onDncList,
  mine,
  call,
  party = 'lead',
  noPhone = false,
}: {
  /** The number is on the do-not-call list. */
  onDncList: boolean;
  /** The viewer holds the lead - always true for a list customer. */
  mine: boolean;
  call: LeadCall;
  /** Who is called, for the tooltip: "The lead will see ..." or "The customer will see ...". */
  party?: 'lead' | 'customer';
  /** A list customer whose file gave no number we can call. */
  noPhone?: boolean;
}) {
  const [config, setConfig] = useState<CallConfig | null>(null);

  useEffect(() => {
    let alive = true;
    getCallConfig()
      .then((loaded) => alive && setConfig(loaded))
      // Unknown is treated as off: a Call button that cannot work is worse
      // than one that says why it is off.
      .catch(() => alive && setConfig({ enabled: false, callerId: null, autoCalls: false }));
    return () => {
      alive = false;
    };
  }, []);

  // A call a lead placed to us counts: one agent, one call at a time.
  const receiving = useIncomingCall((s) => isBusy(s.state));
  // And its note box still open: a call placed now would be a second call bar on top of it (review M26, 2026-11-22).
  const noting = useIncomingCall((s) => incomingOccupiesAgent(s.state) && !isBusy(s.state));
  const onCall = isActive(call.state) || receiving;
  const blocked = noPhone
    ? 'No phone number to call.'
    : callBlockedReason({
        enabled: config ? config.enabled : null,
        holdsLead: mine,
        onDncList,
      });

  return (
    <Button
      variant="secondary"
      disabled={onCall || noting || blocked !== null}
      title={
        onCall
          ? 'A call is in progress.'
          : noting
            ? "Save or skip the last call's note first."
            : (blocked ?? (config?.callerId ? `The ${party} will see ${formatPhone(config.callerId)}` : undefined))
      }
      onClick={call.start}
    >
      {onCall ? 'On call' : 'Call'}
    </Button>
  );
}
