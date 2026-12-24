import { useState } from 'react';
import type { LeadDetail } from '../../api/workspace';
import { Button } from '../../components/Button';
import { BucketBadges } from '../../components/BucketBadges';
import { formatAge, formatDay, formatPhone, formatTime } from '../../lib/format';
import { CallControl } from './CallControl';
import { LeadDetailsForm } from './LeadDetailsForm';
import type { LeadCall } from './useLeadCall';
import { sourceLabel } from '../../lib/source';

/**
 * The workspace's full-width header card: who the lead is, then the two facts
 * an agent checks before calling - the score and how far the questions got -
 * and the two contact actions. Split out of WorkspacePage.tsx, 2026-09-28.
 *
 * **Redesigned plainer - Jeel, 2026-09-29.** The first version read as
 * generated: an initials circle, four tiny letter-spaced UPPERCASE labels, the
 * phone and "WEBINTERFACE" in monospace, a large red score, a coloured dot, a
 * dashed Call button and a "Phase 4" note agents have no reason to understand.
 * Now: the full name at heading size, one quiet line of phone, source and age,
 * two facts with sentence-case labels in the body face, and a plain disabled
 * Call button that explains itself on hover.
 *
 * **The Call button is real - Phase 4.** It was a greyed-out placeholder until
 * browser calling was built; it is now `CallControl.tsx`. Once pressed, the
 * call itself is in the call bar at the foot of the screen, `CallBar.tsx`.
 *
 * **No tier and no Send SMS - Jeel, the same day.** The score beside it already
 * says how strong the lead is, and Send SMS only moved the cursor to the
 * message box that sits right under the header.
 *
 * **The person's buckets - B30.** Under that line, a small badge for each bucket
 * they have been in, the current one first, a held one marked; nothing with one
 * bucket, so the card is as it was (`BucketBadges`).
 */


/**
 * How far the questions got, in the Step column's words (ADMIN-LEADS.md,
 * "Step"): the question they are on, or where they stopped.
 */
export function questionsLabel(conversation: LeadDetail['conversation']): string {
  if (!conversation) return 'Not started';
  // The question's own name from the server - "Q2", or "Q1-a" for the
  // sub-question asked of a lead who said No to question 1. Without one, the
  // words stand alone: the position is an order, not a question number.
  const q = conversation.question;
  switch (conversation.status) {
    case 'completed':
      // A lead who said No ends on the offers question, not on the last one.
      if (conversation.endOutcome === 'offers') return 'Offers only';
      if (conversation.endOutcome === 'wants_contact') return 'Wants a call';
      if (conversation.endOutcome === 'declined') return 'Not interested';
      return 'Completed';
    case 'open':
      if (conversation.agentTookOverAt) return q ? `Agent took over at ${q}` : 'Agent took over';
      // The lead answered the robot's call, or rang us - STATE-MACHINE.md 2d.
      if (conversation.phoneTookOverAt) return q ? `Stopped at ${q} by a call` : 'Stopped by a call';
      return q ? `On ${q}` : 'Open';
    case 'expired':
      return q ? `Stopped at ${q}` : 'Stopped';
    case 'review':
      return q ? `Needs review at ${q}` : 'Needs review';
    case 'suppressed':
      return 'Not sent - blocked';
    case 'called_in':
      // Rang us, someone we did not know: never asked anything (PAY-PER-CALL.md).
      return 'Called in';
    default:
      return conversation.status;
  }
}

/**
 * The call back Seri booked, as the lead's page says it (A15): "Callback
 * booked · Thu, Nov 13 3:00 PM · Wants to order antibiotics" - in the viewer's
 * own time, with her line for whoever calls, and whose it is once taken.
 */
export function aiCallbackLabel(callback: NonNullable<LeadDetail['aiCallback']>): string {
  const at = new Date(callback.at);
  return [`Callback booked · ${formatDay(at)} ${formatTime(at)}`, callback.agentName, callback.note]
    .filter(Boolean)
    .join(' · ');
}

function fullName(lead: LeadDetail): string {
  return [lead.firstName, lead.lastName].filter(Boolean).join(' ') || formatPhone(lead.phone);
}

export function LeadHeader({
  lead,
  mine,
  now,
  call,
  onDetailsSaved,
}: {
  lead: LeadDetail;
  /** The viewer holds the lead - only then may they call it, or type its name and email. */
  mine: boolean;
  now: Date;
  /** This lead's call - owned by the page, which also shows it in the call bar. */
  call: LeadCall;
  /** The name or email was saved (E06): the page reads the lead again. */
  onDetailsSaved?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const score = lead.conversation?.score ?? 0;
  const source = sourceLabel(lead.source);
  const facts = [formatPhone(lead.phone), lead.email, source, lead.receivedAt ? `${formatAge(lead.receivedAt, now)} ago` : null];

  return (
    <article className="card lead-head">
      <div className="lead-head__who">
        {editing ? (
          <LeadDetailsForm
            lead={lead}
            onCancel={() => setEditing(false)}
            onDone={() => {
              setEditing(false);
              onDetailsSaved?.();
            }}
          />
        ) : (
          <>
            <div className="lead-head__title">
              <h1 className="lead-head__name">{fullName(lead)}</h1>
              {/* Only the agent holding the lead may change it (AGENT-WORKSPACE.md). */}
              {mine && (
                <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              )}
            </div>
            <p className="lead-head__facts">
              {facts.filter(Boolean).map((fact, i) => (
                <span key={i} className={i === 0 ? 'tabular' : undefined}>
                  {fact}
                </span>
              ))}
            </p>
          </>
        )}
        <BucketBadges buckets={lead.buckets} bucketCount={lead.bucketCount} />
      </div>

      <dl className="lead-head__stats">
        <div>
          <dt>Score</dt>
          <dd className="tabular">
            {score}
            <span className="lead-head__of"> / 100</span>
          </dd>
        </div>
        <div>
          <dt>Questions</dt>
          <dd>{questionsLabel(lead.conversation)}</dd>
        </div>
      </dl>

      <div className="lead-head__buttons">
        <CallControl onDncList={lead.flags.dnc} mine={mine} call={call} />
      </div>
    </article>
  );
}
