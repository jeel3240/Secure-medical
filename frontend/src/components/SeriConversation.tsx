import type { SeriEnded, SeriHeard, SeriPart, SeriTurn } from '../api/workspace';
import { formatDay, formatPhone, formatTime } from '../lib/format';

/**
 * Seri's part of a call - A19, docs/AI-AGENT.md, "Data"; a call to us she took,
 * F17, docs/TIMELINE.md. For the agent who takes the transfer or the call back,
 * so the caller does not repeat themselves: each line, the caller's or Seri's,
 * in the order said, then how her part ended - "Booked a call back: Mon, Nov 16
 * 3:00 PM", or "Seri stopped - the call did not finish with her" when she failed.
 * After a transfer nobody took she comes back on the call (F10): her comeback's
 * lines follow, under "Nobody took it - back with Seri", with how it ended.
 *
 * The conversation is closed by default, like the answers and the transcript
 * beside it, whose look it shares. **What Seri heard** (F13) shows under it,
 * open: each detail, the newest of each, "read back" where they confirmed it and
 * "saved" where it went into the record (F15) - a detail that differs from one we
 * hold is kept only here, so the agent sees it without opening anything.
 *
 * Shared by the workspace conversation, the Lead Timeline and a list customer's
 * page (`callerName`: the customer's name there; "Lead" by default). Nothing for
 * a call she was not on.
 */

const END_CALL: Record<string, string> = {
  not_interested: 'Ended - not interested',
  wrong_person: 'Ended - wrong person',
  emergency: 'Ended - told to call 911',
  no_response: 'Ended - no response',
  time_limit: 'Ended - three minutes up',
};

/** How her part ended, in words. Null when she ended with nothing - the lead hung up, or a machine answered. */
export function seriEndedText(ended: SeriEnded | null): string | null {
  if (!ended) return null;
  switch (ended.action) {
    case 'transfer_to_agent':
      return 'Put through to a person';
    case 'book_callback': {
      const at = ended.at ? new Date(ended.at) : null;
      return at ? `Booked a call back: ${formatDay(at)} ${formatTime(at)}` : 'Booked a call back';
    }
    case 'send_link':
      return 'Texted the link';
    case 'opt_out':
      return 'Asked not to be called - number blocked';
    case 'end_call':
      return END_CALL[ended.reason ?? ''] ?? 'Ended';
    case 'fallback':
      return 'Seri stopped - the call did not finish with her';
    default:
      return null;
  }
}

const HEARD_LABEL: Record<SeriHeard['field'], string> = {
  first_name: 'First name',
  last_name: 'Last name',
  email: 'Email',
  callback_number: 'Number',
};

/** "read back · saved", what of the two is so - null for neither. */
export function heardMarks(h: Pick<SeriHeard, 'confirmed' | 'saved'>): string | null {
  const marks = [h.confirmed ? 'read back' : null, h.saved ? 'saved' : null].filter(Boolean);
  return marks.length > 0 ? marks.join(' · ') : null;
}

const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : []);

export function SeriConversation({ detail, callerName }: { detail: Record<string, unknown>; callerName?: string | null }) {
  const seri = detail.seri as SeriPart | null | undefined;
  if (!seri) return null;
  const turns = list(seri.turns);
  const ended = seriEndedText(seri.ended ?? null);
  const back = seri.back ?? null;
  const backEnded = back ? seriEndedText(back.ended ?? null) : null;
  const heard = list(seri.heard);
  const said = turns.length > 0 || ended !== null || back !== null;
  if (!said && heard.length === 0) return null;

  const line = (turn: SeriTurn, key: string) => (
    <li key={key} className={`transcript__line transcript__line--${turn.who}`}>
      <span className="transcript__speaker">{turn.who === 'lead' ? callerName || 'Lead' : 'Seri'}</span>
      {turn.text}
    </li>
  );

  return (
    <>
      {said && (
        <details className="transcript">
          <summary>Seri</summary>
          <ol className="transcript__lines">
            {turns.map((turn, i) => line(turn, `t${i}`))}
            {ended && <li className="transcript__line transcript__state">{ended}</li>}
            {back && <li className="transcript__line transcript__state">Nobody took it - back with Seri</li>}
            {back && list(back.turns).map((turn, i) => line(turn, `b${i}`))}
            {backEnded && <li className="transcript__line transcript__state">{backEnded}</li>}
          </ol>
        </details>
      )}
      {heard.length > 0 && (
        <section className="seri-heard" aria-label="What Seri heard">
          <p className="seri-heard__title">What Seri heard</p>
          <dl className="seri-heard__list">
            {heard.map((h, i) => {
              const marks = heardMarks(h);
              return (
                <div key={i} className="seri-heard__row">
                  <dt>{HEARD_LABEL[h.field] ?? h.field}</dt>
                  <dd>
                    {h.field === 'callback_number' ? formatPhone(h.value) : h.value}
                    {marks && <span className="seri-heard__marks"> · {marks}</span>}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      )}
    </>
  );
}
