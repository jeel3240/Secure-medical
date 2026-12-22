import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toApiError } from '../api/client';
import { claimLead, listQueue, releaseLead } from '../api/leads';
import { usePolling } from '../api/usePolling';
import { getLead, getTimeline, markRead, outcomeLabel, type LeadDetail, type TimelineEntry } from '../api/workspace';
import { useAuth } from '../auth/store';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Spinner } from '../components/Spinner';
import { ActionsPanel } from './workspace/ActionsPanel';
import { Conversation } from './workspace/Conversation';
import { LeadAnswers } from './workspace/LeadAnswers';
import { CallBar } from './workspace/CallBar';
import { aiCallbackLabel, LeadHeader } from './workspace/LeadHeader';
import { LeadNotes } from './workspace/LeadNotes';
import { SmsCompose } from './workspace/SmsCompose';
import { useLeadCall } from './workspace/useLeadCall';
import { formatTime, leadName } from '../lib/format';
import { mayRelease } from '../lib/lock';
import { useIncomingCall } from '../lib/incoming-call';
import { isBusy } from '../lib/incoming-state';
import { useSecond } from '../lib/useSecond';

/**
 * One lead, one screen: who they are, what they said, and every action an agent
 * can take without leaving the page. DESIGN-PROMPT.md 3. Phase 3 task 17,
 * redesigned 2026-09-28 to the mockup Jeel supplied.
 *
 * The shape is a full-width header - who, score, age, source, flow state, and
 * the two contact actions - over three columns: what the lead told us, the
 * conversation, and the wrap-up. `FRONTEND.md` records what changed and why.
 *
 * **One page for every lead, picked or not - Jeel, 2026-09-28.** Opening a
 * lead to look at it and picking it used to land on two different pages. Now
 * both land here, and the only difference is whether the actions work: on a
 * lead you hold they do; on any other they are switched off, with Pick right
 * there. The server refuses a write from anyone who does not hold the lead, so
 * the switched-off controls are a courtesy, not the lock - AGENT-WORKSPACE.md.
 *
 * A call, once placed, is in `workspace/CallBar.tsx`, docked at the foot of the
 * screen. The header card is `workspace/LeadHeader.tsx`, the left column
 * `workspace/LeadAnswers.tsx` and `workspace/LeadNotes.tsx`, the SMS box `SmsCompose.tsx` and the wrap-up
 * `ActionsPanel.tsx`. This page holds the data, picking and releasing, and the
 * layout.
 */

export function WorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const leadId = Number(id);
  const navigate = useNavigate();
  const now = useSecond();
  const me = useAuth((s) => s.user);

  const [releasing, setReleasing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [place, setPlace] = useState<{ index: number; total: number } | null>(null);

  const valid = Number.isInteger(leadId) && leadId > 0;

  const fetcher = useCallback(() => getLead(leadId), [leadId]);
  const { data: lead, loading, error, refresh } = usePolling<LeadDetail>(fetcher, {
    enabled: valid,
  });

  // The conversation polls separately from the header. Both are cheap, and
  // keeping them apart means a slow thread cannot hold up the card an agent is
  // reading while the phone rings.
  const timelineFetcher = useCallback(() => getTimeline(leadId), [leadId]);
  const { data: entries, refresh: refreshTimeline } = usePolling<TimelineEntry[]>(timelineFetcher, {
    enabled: valid,
  });

  // After a write: the card, and the timeline too, so a saved note shows in the
  // Notes card and a sent text in the thread at once, not on the next poll.
  const refreshAll = useCallback(async () => {
    await Promise.all([refresh(), refreshTimeline()]);
  }, [refresh, refreshTimeline]);

  // This lead's call. Owned here because two parts of the page use it: the
  // header's Call button starts it, and the call bar at the foot of the screen
  // shows it. Leaving the lead ends the call - `useLeadCall`.
  const reloadAfterCall = useCallback(() => void refreshAll(), [refreshAll]);
  const call = useLeadCall(leadId, reloadAfterCall);
  // An answered incoming call's bar sits in the same place; the page leaves it room too.
  const incomingBar = useIncomingCall((s) => s.state.phase === 'call');
  // A lead's call taken here is a call under way too: Release waits for it (review M27, 2026-11-22).
  const incomingLive = useIncomingCall((s) => isBusy(s.state));

  /**
   * "Lead 3 of 12" - where this one sits in the queue an agent is working
   * down. Fetched once rather than polled: it is orientation, not live data,
   * and a number that shuffled under the reader would be worse than a stale
   * one. Absent when the lead is not in the queue at all, which is normal -
   * opening it may have been what took it out.
   */
  useEffect(() => {
    if (!valid) return;
    let alive = true;
    void listQueue()
      .then((queue) => {
        if (!alive) return;
        const index = queue.leads.findIndex((l) => l.id === leadId);
        setPlace(index >= 0 ? { index: index + 1, total: queue.total } : null);
      })
      .catch(() => setPlace(null));
    return () => {
      alive = false;
    };
  }, [leadId, valid]);

  const mine = Boolean(lead?.claimedBy && me && lead.claimedBy.id === me.id);

  /**
   * Working the lead is what clears the unread flag - AGENT-WORKSPACE.md, "Marking a lead read". Only once
   * it is yours: looking at a lead is not handling it, and marking the reply
   * read is what lets an expired lead leave the queue, so a glance must not do
   * it. Fired only while the flag is set, so a poll every five seconds does not
   * post it again and again.
   */
  useEffect(() => {
    if (mine && lead?.flags.unread) {
      // A failure is left to the next poll, which fires this again while the
      // flag is still set; it must not surface as an uncaught error.
      markRead(lead.id)
        .then(refresh)
        .catch(() => undefined);
    }
  }, [mine, lead?.id, lead?.flags.unread, refresh]);

  /**
   * Arrived from a missed call's **Call back** (`layout/IncomingCall.tsx`):
   * dial as soon as the lead is theirs. Once - the flag is taken off the
   * history entry, so a reload or Back does not ring the lead again. If
   * someone else holds the lead, nothing is dialled and the page says who.
   */
  const location = useLocation();
  const callBack = Boolean((location.state as { callBack?: boolean } | null)?.callBack);
  const startCall = call.start;
  useEffect(() => {
    if (!callBack || !lead) return;
    navigate(location.pathname, { replace: true, state: null });
    if (mine && !lead.flags.dnc) startCall();
  }, [callBack, lead, mine, startCall, navigate, location.pathname]);

  /** Pick from inside the page: the lead becomes yours and the actions wake up. */
  const pick = async () => {
    setPicking(true);
    setPickError(null);
    try {
      await claimLead(leadId);
    } catch (err) {
      // Someone was first - their name is in the message, and the refresh
      // below turns this page into their lead, read-only.
      setPickError(toApiError(err).message);
    } finally {
      await refresh();
      setPicking(false);
    }
  };

  /**
   * Back to the queue, and nothing else - Jeel, 2026-10-08. Until then this
   * also released the lead: an agent who called, got voicemail and went back
   * to the list had let the lead go without meaning to, and the next agent
   * picked it up. Leaving a page is not a decision about the lead. It stays
   * with the agent who holds it - "Resume" in their queue - until they save an
   * outcome or press Release.
   */
  const backToQueue = () => navigate('/queue');

  /**
   * Lets the lead go, deliberately: the holder's own, or - for a superadmin -
   * anyone's, which is the way out of a lead locked to an agent who is not
   * there. The server records who released it, and that it was forced.
   */
  const release = async () => {
    setReleasing(true);
    setPickError(null);
    try {
      await releaseLead(leadId);
    } catch (err) {
      setPickError(toApiError(err).message);
    } finally {
      await refresh();
      setReleasing(false);
    }
  };

  if (!Number.isInteger(leadId) || leadId < 1) {
    return <Banner tone="error">That is not a lead id.</Banner>;
  }

  if (loading) {
    return (
      <div className="loading-block">
        <Spinner />
      </div>
    );
  }

  if (!lead) {
    return (
      <>
        <Banner tone="error">{error ?? 'That lead could not be loaded.'}</Banner>
        <Link to="/queue">Back to queue</Link>
      </>
    );
  }

  const held = lead.claimedBy;
  const messageCount = (entries ?? []).filter(
    (e) => e.kind === 'sms' || e.kind === 'inbound' || e.kind === 'agent_sms'
  ).length;

  return (
    <section className={`workspace${call.state.phase === 'idle' && !incomingBar ? '' : ' workspace--call-bar'}`}>
      <div className="workspace__top">
        <div className="workspace__top-left">
          <Button variant="ghost" onClick={backToQueue}>
            &larr; Back to queue
          </Button>
          {place && (
            <span className="workspace__place">
              Lead {place.index} of {place.total}
            </span>
          )}
        </div>
        {held && (
          <div className="workspace__top-right">
            <span className="workspace__held">
              <span className="workspace__held-dot" aria-hidden="true" />
              Held by {mine ? 'you' : held.name} · since {formatTime(new Date(held.at))}
            </span>
            {/* Not while a call is under way: the call belongs to whoever holds the lead. */}
            {mayRelease(held, me) && (
              <Button
                variant="ghost"
                onClick={() => void release()}
                loading={releasing}
                disabled={call.state.phase !== 'idle' || incomingLive}
              >
                Release
              </Button>
            )}
          </div>
        )}
      </div>

      {error && <Banner tone="warning">{error} Showing the last update.</Banner>}
      {pickError && <Banner tone="error">{pickError}</Banner>}

      {!mine && (
        <div className={`workspace__viewing${held ? ' workspace__viewing--held' : ''}`}>
          <span>
            {held
              ? `${held.name} is working this lead. You can look, but not act on it.`
              : lead.closed
                ? 'This lead is closed. Pick it up only to work it again.'
                : 'You are viewing this lead. Pick it up to text them or record an outcome.'}
          </span>
          {!held && (
            <Button loading={picking} onClick={() => void pick()}>
              Pick up
            </Button>
          )}
        </div>
      )}

      {/* A blocked number stops every action, not just SMS - the flag is what
          the disposition and compose controls read. */}
      {lead.flags.dnc && (
        <Banner tone="error">
          This number is on the do-not-call list. Calling and texting are blocked.
        </Banner>
      )}
      {lead.flags.needsReview && (
        <Banner tone="warning">
          Unclear replies - read the raw messages below before acting.
        </Banner>
      )}

      <LeadHeader lead={lead} mine={mine} now={now} call={call} onDetailsSaved={() => void refreshAll()} />

      <div className="workspace__flags">
        {/* "Closed · Sold": why, once it was asked (B04). */}
        {lead.closed && <Badge tone="muted">{outcomeLabel('closed', lead.closed.reason)}</Badge>}
        {lead.flags.dnc && <Badge tone="muted">DNC</Badge>}
        {/* The queue's own words for it. A badge, like every other state of
            the lead - not a sentence across the page. */}
        {lead.flags.missedCall && <Badge tone="warning">Missed call</Badge>}
        {/* A "yes" on the robot's call nobody took (T22): the queue's words,
            kept here once the lead is picked up and the queue says Working. */}
        {lead.flags.missedYes && <Badge tone="warning">Wants a call</Badge>}
        {/* A time the lead picked with Seri, for a person to call them (A15). */}
        {lead.aiCallback && <Badge tone="navy">{aiCallbackLabel(lead.aiCallback)}</Badge>}
        {lead.flags.needsReview && <Badge tone="warning">Needs review</Badge>}
        {lead.flags.expired && <Badge tone="muted">Expired</Badge>}
        {lead.conversation?.agentTookOverAt && (
          <Badge tone="navy">Agent handling - questions stopped</Badge>
        )}
        {/* The lead answered the robot's call, or rang us (2d): their texts
            come to a person, as after an agent's text. */}
        {lead.conversation?.phoneTookOverAt && !lead.conversation.agentTookOverAt && (
          <Badge tone="navy">Phone call - questions stopped</Badge>
        )}
      </div>

      <div className="workspace__grid">
        <div className="workspace__col workspace__col--left">
          <LeadAnswers lead={lead} />
          <LeadNotes entries={entries} />
        </div>

        <div className="workspace__col workspace__col--center">
          <article className="card convo-card">
            <header className="convo-card__head">
              <h2 className="card__title">
                Conversation
                <span className="convo-card__count">
                  {messageCount} {messageCount === 1 ? 'message' : 'messages'} · SMS
                </span>
              </h2>
              <Link className="convo-card__link" to={`/leads/${lead.id}/timeline`}>
                Full timeline &rarr;
              </Link>
            </header>

            <div className="convo-card__body">
              {entries ? (
                <Conversation
                  entries={entries}
                  leadFirstName={lead.firstName ?? 'Lead'}
                />
              ) : (
                <div className="workspace__pending">Loading the conversation...</div>
              )}
            </div>

            <SmsCompose lead={lead} refresh={refreshAll} canAct={mine} />
          </article>
        </div>

        <div className="workspace__col workspace__col--right">
          <ActionsPanel lead={lead} refresh={refreshAll} canAct={mine} />
        </div>
      </div>
      <CallBar
        who={{ leadId: lead.id, name: leadName(lead), phone: lead.phone }}
        call={call}
        now={now}
        onNoteSaved={reloadAfterCall}
        raised={incomingBar}
      />
    </section>
  );
}
