import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getConfig, setAiAgent, setBucketCalls, setBucketTexts, type AdminConfig } from '../../api/admin';
import { toApiError } from '../../api/client';
import { usePolling } from '../../api/usePolling';
import { Banner } from '../../components/Banner';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LiveStatus } from '../../components/LiveStatus';
import { Segmented, type SegmentedOption } from '../../components/Segmented';
import { Spinner } from '../../components/Spinner';
import { Switch } from '../../components/Switch';
import { TierSignal } from '../../components/TierSignal';
import { namesBuckets } from '../../lib/buckets';
import { clockText, daysText, minutesText } from '../../lib/call-settings';
import { formatPhone } from '../../lib/format';

/**
 * Admin > Configuration: what we ask, and what each answer is worth.
 *
 * DESIGN-PROMPT.md 6b and 6c, merged into one page; ADMIN.md. Phase 3 task 23.
 *
 * **Read-only, and that is a decision** - Jeel, 2026-09-23. A mistyped point
 * value silently reshuffles the queue; a broken opener costs a second segment
 * on every message or drops the STOP wording. Those changes go through a
 * numbered migration, so there is a PR, a review and a history of who changed
 * what. There is no Save here and no Recalculate, and the endpoint has no
 * writer to call.
 *
 * The page's value is that it reads the live rows every few seconds: it shows
 * what the state machine is *actually* using, not what a document says it
 * should be.
 *
 * **Laid out like the other admin pages - Jeel, 2026-09-28:** "too messy". The
 * blue box, the copy in a code font on grey, the upper-case labels, the
 * coloured tier pills and three paragraphs of notes are gone. Four cards with
 * plain rows; each card's one caveat is a quiet line at its foot; the tiers use
 * the queue's signal bars.
 *
 * **The automated call - T24, AUTO-CALLS.md.** A Call script card, every
 * line the robot says in the order a lead can hear them, in the Messages
 * card's own rows; and a Calls card, with the values the robot reads -
 * whether it is on, when it calls, how long things ring. The link it texts is
 * with the other texts, counted like them.
 *
 * **Three tabs - Jeel, 2026-10-25:** the one page had grown too long to read.
 * Texts (the messages and their settings), Scoring (points and tiers) and
 * Calls (the call script and its settings), on the navy switcher the other
 * pages use, the tab kept in the address.
 *
 * **One bucket at a time - B31.** With more than one bucket, a Bucket picker
 * above the tabs, kept in the address beside the tab (`?bucket=`); each card that
 * is the bucket's - Messages, Scoring, the call script or lines, Seri - names it,
 * and each that every bucket shares says so. With one bucket the page is as it
 * was. A bucket with no robot script shows its own call lines in the script's
 * place: what Seri's calls say word for word.
 *
 * **A bucket's switches - B32.** Beside Seri's, the shown bucket's texts switch
 * (a Texts card on Texts) and its calls switch (a Calls card on Calls; the
 * settings every bucket shares, "Calls" until then, are "Call settings"). Each is
 * one `SwitchCard`: an on/off toggle (B57), one line on what follows, and a
 * confirm before it switches, recorded by whoever clicked. Switching on cannot
 * be done where it could do nothing - texts with no EZ Texting group, calls with
 * no knowledge pack, the toggle disabled; off always works.
 */

/**
 * What a placeholder stands for, as the page shows it: `{first_name}` in a
 * text, `{callback_number}` in the voicemail - the calling number itself when
 * calling is set up - and `{place}` in the hold line.
 */
export function placeholderText(name: string, callbackNumber: string | null): string {
  if (name === 'first_name') return 'first name';
  if (name === 'callback_number') return callbackNumber ? formatPhone(callbackNumber) : 'our number';
  if (name === 'place') return '2, 3…';
  return name.replace(/_/g, ' ');
}

/** Each placeholder marked where it sits, so the part filled in is visible. */
function withPlaceholders(body: string, callbackNumber: string | null = null): ReactNode {
  return body.split(/(\{[a-z_]+\})/).map((part, i) => {
    const name = /^\{([a-z_]+)\}$/.exec(part)?.[1];
    return name ? (
      <mark key={i} className="config-msg__var">
        {placeholderText(name, callbackNumber)}
      </mark>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    );
  });
}

/** What picks a line, under it: "Key 1, or: yes, yeah, yep". */
export function pickedBy(line: { press: string | null; words: string[] }): string | null {
  if (!line.press) return null;
  return line.words.length > 0 ? `Key ${line.press}, or: ${line.words.join(', ')}` : `Key ${line.press}`;
}

/** "Responded at all" and "Completed all questions", as plain sentences. */
const AWARD_LABEL: Record<string, string> = {
  responded: 'Replied at all',
  completed: 'Answered the questions',
};

/**
 * A question as the Messages card names it - "Q2", "Q1-a" - joined to what it
 * asks, so "After Q2" there and this card's points can be matched: "Q2 · Used
 * telemedicine", "Q1-a · Offers". The name comes from the server, which has
 * the one rule for it; a question it could only call by its heading is not
 * said twice.
 */
export function questionTitle(question: { short: string; heading: string }): string {
  return question.short === question.heading ? question.heading : `${question.short} · ${question.heading}`;
}

/** The page's tabs - Jeel, 2026-10-25: one long page was too much to read. */
type ConfigTab = 'texts' | 'scoring' | 'calls';

const TABS: SegmentedOption<ConfigTab>[] = [
  { value: 'texts', label: 'Texts' },
  { value: 'scoring', label: 'Scoring' },
  { value: 'calls', label: 'Calls' },
];

/**
 * The tab in the address, `?tab=calls`, so a reload or a link keeps it - like
 * Admin > Leads' view. Texts, the first, is the plain address; anything else
 * reads as Texts.
 */
export function readConfigTab(raw: string | null): ConfigTab {
  return TABS.find((tab) => tab.value === raw)?.value ?? 'texts';
}

/**
 * The address for a tab and a bucket (B31): `?tab=calls&bucket=haircare`. The
 * first tab and the first bucket are the plain address, as Texts always was.
 */
export function configAddress(tab: ConfigTab, bucket: string, firstBucket: string | undefined): Record<string, string> {
  const params: Record<string, string> = {};
  if (tab !== 'texts') params.tab = tab;
  if (bucket && bucket !== firstBucket) params.bucket = bucket;
  return params;
}

/** A card's title, naming the shown bucket on a card that is the bucket's - only with more than one (B31). */
export function bucketTitle(title: string, bucketName: string | null): string {
  return bucketName ? `${title} · ${bucketName}` : title;
}

/** A shared card's note, saying it is every bucket's - only with more than one (B31). */
export function sharedMeta(meta: string | null, named: boolean): string | null {
  if (!named) return meta;
  return meta ? `${meta} · every bucket` : 'Every bucket';
}

/** What the page fetched: the configuration, and a bucket in the address that is not one - the first shown instead. */
interface Fetched {
  config: AdminConfig;
  unknownBucket: string | null;
}

export function ConfigPage() {
  const [params, setParams] = useSearchParams();
  const tab = readConfigTab(params.get('tab'));
  const asked = params.get('bucket') ?? '';
  const fetcher = useCallback(async (): Promise<Fetched> => {
    try {
      return { config: await getConfig(asked || undefined), unknownBucket: null };
    } catch (err) {
      // An old link to a bucket there is not: the first instead, the address put right below.
      if (asked && toApiError(err).code === 'invalid_bucket') return { config: await getConfig(), unknownBucket: asked };
      throw err;
    }
  }, [asked]);
  // A bucket picked keeps the last one's cards on screen, faded, until its own land.
  const { data: fetched, loading, error, updatedAt, refresh, switching } = usePolling<Fetched>(fetcher, { keepPreviousData: true });
  const data = fetched?.config ?? null;
  const first = data?.buckets[0]?.key;
  // The bucket the page is showing, or about to: the one asked for once it is known to be one.
  const shownBucket = data && data.buckets.some((b) => b.key === asked) ? asked : (data?.bucket.key ?? '');
  // Replaces the address, so Back leaves the page rather than stepping through tabs or buckets.
  const go = (next: { tab?: ConfigTab; bucket?: string }) =>
    setParams(configAddress(next.tab ?? tab, next.bucket ?? shownBucket, first), { replace: true });
  const show = (next: ConfigTab) => go({ tab: next });

  const unknownBucket = fetched?.unknownBucket ?? null;
  useEffect(() => {
    if (unknownBucket && unknownBucket === asked) setParams(configAddress(tab, '', undefined), { replace: true });
  }, [unknownBucket, asked, tab, setParams]);

  if (loading) {
    return (
      <div className="loading-block">
        <Spinner />
      </div>
    );
  }

  if (!data) return <Banner tone="error">{error ?? 'Configuration could not be loaded.'}</Banner>;

  // The bucket's name on its cards, and "every bucket" on the shared ones - only with more than one.
  const named = namesBuckets(data.buckets.length);
  const bucketName = named ? data.bucket.name : null;

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">Configuration</h1>
          <p className="page-subtitle">
            The live values the texts and the automated calls are using. Read-only - changes go
            through a pull request - apart from the bucket's switches: texts, calls and Seri.
          </p>
        </div>
        <div className="page-header__status">
          {named && (
            <select className="select-input" value={shownBucket} onChange={(e) => go({ bucket: e.target.value })} aria-label="Bucket">
              {data.buckets.map((b) => (
                <option key={b.key} value={b.key}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
          <Segmented label="Section" value={tab} onChange={show} options={TABS} />
          <LiveStatus updatedAt={updatedAt} paused={Boolean(error)} />
        </div>
      </div>

      {error && <Banner tone="warning">{error} Showing the last update.</Banner>}

      {/* Each tab the same two columns: the long list on the left, its
          settings beside it. */}
      <div className={`config${switching ? ' is-switching' : ''}`}>
        {tab === 'texts' && (
          <>
            <MessagesCard data={data} bucketName={bucketName} />
            <div className="config__side">
              <TextsCard bucket={data.bucket} texts={data.texts} onChanged={refresh} bucketName={bucketName} />
              <SettingsCard settings={data.settings} named={named} />
            </div>
          </>
        )}
        {tab === 'scoring' && (
          <>
            <ScoringCard scoring={data.scoring} bucketName={bucketName} />
            <TiersCard tiers={data.tiers} named={named} />
          </>
        )}
        {tab === 'calls' && (
          <>
            <CallLinesCard
              own={data.callLines}
              callbackNumber={data.callSettings.callbackNumber}
              bucketName={bucketName}
            />
            <div className="config__side">
              <CallsCard
                calls={data.calls}
                aiAgent={data.aiAgent}
                autoCalls={data.callSettings.on}
                onChanged={refresh}
                bucketName={bucketName}
              />
              <SeriCard aiAgent={data.aiAgent} autoCalls={data.callSettings.on} onChanged={refresh} bucketName={bucketName} />
              <CallSettingsCard settings={data.callSettings} named={named} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** Every text a lead can receive, as it is sent, with its length and segments. */
function MessagesCard({ data, bucketName }: { data: AdminConfig; bucketName: string | null }) {
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">{bucketTitle('Messages', bucketName)}</h2>
        <span className="card-head__meta">
          {data.flow ? `${data.flow.name} · as a lead receives them` : 'No flow is active'}
        </span>
      </header>

      <ol className="config-msgs">
        {data.messages.map((message) => (
          <li key={message.key} className="config-msg">
            <div className="config-msg__label">
              <span className="config-msg__name">{message.name}</span>
              <span className="config-msg__when">{message.when}</span>
            </div>
            <div>
              <p className="config-msg__body">{withPlaceholders(message.body)}</p>
              <p className={`config-msg__meta${message.costsExtraSegment ? ' config-msg__meta--warn' : ''}`}>
                <span className="tabular">
                  {message.personalised ? `Up to ${message.worstCaseLength}` : message.length} characters
                </span>
                {' · '}
                {message.segments} segment{message.segments === 1 ? '' : 's'}
                {message.costsExtraSegment && ' - billed as more than one'}
              </p>
            </div>
          </li>
        ))}
      </ol>

      <p className="card-note">
        {data.longestNameIsFallback
          ? `Lengths are counted with "${data.longestFirstName}", the word used when a lead has no first name - no name on file is longer.`
          : `Lengths are counted with the longest first name on file, "${data.longestFirstName}".`}{' '}
        Over {data.settings.segmentLimit} characters costs a second segment. The STOP confirmation
        is sent by EZ Texting, not by us, so it is not listed.
      </p>
    </section>
  );
}

/** The values the texts' state machine reads that are not copy or scoring. */
function SettingsCard({ settings, named }: { settings: AdminConfig['settings']; named: boolean }) {
  const meta = sharedMeta(null, named);
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">Settings</h2>
        {meta && <span className="card-head__meta">{meta}</span>}
      </header>
      <dl className="kv">
        <div className="kv__row">
          <dt>Conversation expires after</dt>
          <dd className="tabular">{settings.expiryDays} days</dd>
        </div>
        <div className="kv__row">
          {/* The setting counts clarifications, not unclear replies: at 1,
              the first unclear reply is clarified and the second goes to
              review. "Unclear replies before review: 1" read as the
              opposite. STATE-MACHINE.md, rule 4. */}
          <dt>Clarifications before review</dt>
          <dd className="tabular">{settings.maxInvalidBeforeReview}</dd>
        </div>
        <div className="kv__row">
          <dt>Segment limit</dt>
          <dd className="tabular">{settings.segmentLimit} characters</dd>
        </div>
      </dl>
    </section>
  );
}

function ScoringCard({ scoring, bucketName }: { scoring: AdminConfig['scoring']; bucketName: string | null }) {
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">{bucketTitle('Scoring', bucketName)}</h2>
        <span className="card-head__meta">Points per answer</span>
      </header>
      <dl className="kv">
        {scoring.awards.map((award) => (
          <div key={award.code} className="kv__row">
            <dt>{AWARD_LABEL[award.code] ?? award.label ?? award.code}</dt>
            <dd className="tabular">+{award.points}</dd>
          </div>
        ))}
        {scoring.questions.map((question) => (
          <div key={question.question} className="kv__group">
            <dt className="kv__group-title">{questionTitle(question)}</dt>
            {question.choices.map((choice) => (
              <div key={choice.choice} className="kv__row kv__row--sub">
                <dt>{choice.label ?? choice.choice}</dt>
                <dd className="tabular">+{choice.points}</dd>
              </div>
            ))}
          </div>
        ))}
        <div className="kv__row kv__row--total">
          <dt>Maximum</dt>
          <dd className="tabular">{scoring.maxScore}</dd>
        </div>
      </dl>
    </section>
  );
}

function TiersCard({ tiers, named }: { tiers: AdminConfig['tiers']; named: boolean }) {
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">Tiers</h2>
        <span className="card-head__meta">{sharedMeta('Score bands', named)}</span>
      </header>
      <dl className="kv">
        {tiers.map((tier) => (
          <div key={tier.name} className="kv__row">
            <dt>
              <TierSignal tier={tier.name} />
            </dt>
            <dd className="tabular">
              {tier.minScore} - {tier.maxScore}
            </dd>
          </div>
        ))}
      </dl>
      {/* Leads keep the score they were given; nothing rescores on its
          own - ADMIN.md, "Decisions". */}
      <p className="card-note">A rule change does not rescore leads already scored.</p>
    </section>
  );
}

/**
 * The bucket's own call lines - stop, the recording notice, hold, busy, the
 * voicemail - which Seri's calls say word for word, outside her own words (B31,
 * T24). Every call is hers since B54, which removed the robot's script.
 */
function CallLinesCard({
  own,
  callbackNumber,
  bucketName,
}: {
  own: AdminConfig['callLines'];
  callbackNumber: string | null;
  bucketName: string | null;
}) {
  const shown = own.lines.length > 0 ? own : null;
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">{bucketTitle('Call lines', bucketName)}</h2>
        <span className="card-head__meta">Said on its calls, outside Seri's words</span>
      </header>

      {shown && (
        <>
          <ol className="config-msgs">
            {shown.lines.map((line) => {
              const picked = pickedBy(line);
              return (
                <li key={line.key} className="config-msg">
                  <div className="config-msg__label">
                    <span className="config-msg__name">{line.name}</span>
                    <span className="config-msg__when">{line.when}</span>
                  </div>
                  <div>
                    <p className="config-msg__body">{withPlaceholders(line.body, callbackNumber)}</p>
                    {picked && <p className="config-msg__meta">{picked}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="card-note">
            Spoken in the voice {shown.voice}. The link it texts is under Texts, with the other
            messages.
          </p>
        </>
      )}
    </section>
  );
}

/** What a switch's card says: the switch, one line on what follows, and whether it can be switched on. */
export interface SwitchState {
  label: 'On' | 'Off';
  note: string | null;
  canSwitchOn: boolean;
}

/**
 * What Seri's card says - pure, for the test. Whether the bucket's calls go to
 * her (B35): its switch on, her key set, a knowledge pack for the bucket, and
 * automated calls on. With her off, none of its leads is called (B54).
 */
export function seriState(aiAgent: AdminConfig['aiAgent'], autoCalls: boolean): SwitchState {
  const label = aiAgent.on ? 'On' : 'Off';
  const name = aiAgent.bucket.name;
  if (!aiAgent.keySet) {
    return {
      label,
      note: aiAgent.on ? 'On, but OPENAI_API_KEY is not set: none of its leads is called.' : 'OPENAI_API_KEY is not set on the server.',
      canSwitchOn: false,
    };
  }
  if (!aiAgent.packed) {
    return {
      label,
      note: aiAgent.on ? `On, but ${name} has no knowledge pack: she takes none of its calls.` : `${name} has no knowledge pack, so Seri cannot take its calls.`,
      canSwitchOn: false,
    };
  }
  if (!autoCalls) return { label, note: 'Automated calls are off: no call goes to her either way.', canSwitchOn: true };
  if (aiAgent.on) return { label, note: 'Its automated calls go to Seri.', canSwitchOn: true };
  return { label, note: 'None of its leads is called while she is off.', canSwitchOn: true };
}

/**
 * What the Texts card says - pure, for the test (B32). Whether the bucket's new
 * people are taken in and texted (B26): its switch on, its EZ Texting group set
 * and on the account, and this server sending at all. With no group, on is not
 * offered: there is nobody to read.
 */
export function textsState(texts: AdminConfig['texts']): SwitchState {
  const label = texts.on ? 'On' : 'Off';
  if (texts.group === null) {
    return {
      label,
      note: texts.on ? 'On, but its EZ Texting group is not set: nobody is read.' : 'Its EZ Texting group is not set yet.',
      canSwitchOn: false,
    };
  }
  if (texts.groupMissing) return { label, note: `${texts.group} is missing on EZ Texting: nobody is read until it is back.`, canSwitchOn: true };
  if (!texts.sending) return { label, note: 'Sending is off on this server: no text goes out either way.', canSwitchOn: true };
  if (texts.on) return { label, note: `New people in ${texts.group} are taken in and texted.`, canSwitchOn: true };
  return { label, note: `Nobody new is taken in: people wait in ${texts.group}.`, canSwitchOn: true };
}

/**
 * What the Calls card says - pure, for the test (B32). Whether the bucket's leads
 * are called (B34): its switch on and automated calls on - and, as every call is
 * Seri's (B54), her on for it, with her key and its pack. With no pack, on is not
 * offered: she cannot take its calls.
 */
export function callsState(calls: AdminConfig['calls'], aiAgent: AdminConfig['aiAgent'], autoCalls: boolean): SwitchState {
  const label = calls.on ? 'On' : 'Off';
  const name = aiAgent.bucket.name;
  if (!aiAgent.packed) {
    return {
      label,
      note: calls.on ? `On, but ${name} has no knowledge pack: none of its leads is called.` : `${name} has no knowledge pack, so none of its leads can be called.`,
      canSwitchOn: false,
    };
  }
  if (!autoCalls) return { label, note: 'Automated calls are off: nobody is called either way.', canSwitchOn: true };
  if (!calls.on) return { label, note: 'None of its leads is called.', canSwitchOn: true };
  if (!aiAgent.on || !aiAgent.keySet) return { label, note: 'On, but Seri is off for it: none of its leads is called.', canSwitchOn: true };
  return { label, note: 'Its leads are called, by Seri.', canSwitchOn: true };
}

/**
 * A switch the page can change - Seri's (Jeel, 2026-11-24), the bucket's texts
 * and calls (B32): an on/off toggle in its row (`Switch`, B57 - the header's
 * "Taking calls" look, Jeel 2026-12-06), one line on what follows, and a confirm
 * before it switches - the toggle flips only once the server has it. The change
 * is in the activity log by whoever clicked; a refusal shows in the dialog, which
 * stays open. It cannot be switched on where the state says that could do
 * nothing - the toggle disabled, the line saying why; off always works.
 */
function SwitchCard({
  title,
  meta,
  row,
  on,
  state,
  ask,
  consequence,
  onSwitch,
  onChanged,
}: {
  title: string;
  meta: string;
  /** The row's name - "Seri", "Texts", "Calls". */
  row: string;
  on: boolean;
  state: SwitchState;
  /** The confirm's title, for the way it would switch: "Switch texts on?". */
  ask: string;
  /** What follows, said in the confirm. */
  consequence: string;
  onSwitch: (on: boolean) => Promise<unknown>;
  onChanged: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const turningOn = !on;
  const action = turningOn ? 'Switch on' : 'Switch off';

  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">{title}</h2>
        <span className="card-head__meta">{meta}</span>
      </header>
      <dl className="kv">
        <div className="kv__row">
          <dt>{row}</dt>
          <dd>
            <Switch
              checked={on}
              label={row}
              text={state.label}
              disabled={turningOn && !state.canSwitchOn}
              title={turningOn && !state.canSwitchOn ? 'It cannot be switched on now - the line below says why.' : `${action} - asks first`}
              onClick={() => setConfirming(true)}
            />
          </dd>
        </div>
      </dl>
      {state.note && <p className="card-note">{state.note}</p>}
      {confirming && (
        <ConfirmDialog
          title={ask}
          confirmLabel={action}
          onConfirm={async () => {
            await onSwitch(turningOn);
            setConfirming(false);
            await onChanged();
          }}
          onClose={() => setConfirming(false)}
        >
          <p>{consequence}</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

/**
 * Seri's switch - Jeel, 2026-11-24: so she can be stopped from a browser rather
 * than a command on the server. The shown bucket's since B35 - the one picked at
 * the top (B31). AI-AGENT.md section 7.
 */
function SeriCard({
  aiAgent,
  autoCalls,
  onChanged,
  bucketName,
}: {
  aiAgent: AdminConfig['aiAgent'];
  autoCalls: boolean;
  onChanged: () => Promise<void>;
  bucketName: string | null;
}) {
  const name = aiAgent.bucket.name;
  return (
    <SwitchCard
      title={bucketTitle('Seri', bucketName)}
      meta="The AI agent who makes its calls"
      row="Seri"
      on={aiAgent.on}
      state={seriState(aiAgent, autoCalls)}
      ask={aiAgent.on ? 'Switch Seri off?' : 'Switch Seri on?'}
      consequence={
        aiAgent.on
          ? `None of the ${name} leads is called until she is on again. A call already with Seri finishes with her.`
          : `The next ${name} call goes to Seri.`
      }
      onSwitch={(on) => setAiAgent(aiAgent.bucket.key, on)}
      onChanged={onChanged}
    />
  );
}

/**
 * The bucket's texts switch - B32, as `npm run bucket -- texts` sets it (B26):
 * on, the worker's next read takes in and texts everyone waiting in its EZ
 * Texting group; off, nobody new is, and a conversation already going goes on.
 * BUCKETS.md, "Switching a bucket on".
 */
function TextsCard({
  bucket,
  texts,
  onChanged,
  bucketName,
}: {
  bucket: AdminConfig['bucket'];
  texts: AdminConfig['texts'];
  onChanged: () => Promise<void>;
  bucketName: string | null;
}) {
  return (
    <SwitchCard
      title={bucketTitle('Texts', bucketName)}
      meta={texts.group ? `EZ Texting group: ${texts.group}` : 'No EZ Texting group yet'}
      row="Texts"
      on={texts.on}
      state={textsState(texts)}
      ask={texts.on ? 'Switch texts off?' : 'Switch texts on?'}
      consequence={
        texts.on
          ? `Nobody new is taken into ${bucket.name} or texted until texts are on again; people wait in its EZ Texting group. A conversation already going goes on.`
          : `Everyone waiting in ${texts.group ?? 'its EZ Texting group'} is taken in and sent the first question, however long ago they were added.`
      }
      onSwitch={(on) => setBucketTexts(bucket.key, on)}
      onChanged={onChanged}
    />
  );
}

/**
 * The bucket's calls switch - B32, as `npm run bucket -- calls` sets it (B34):
 * the dialler's next look follows it; a call already going goes on. Every call
 * is Seri's (B54), so with her off for the bucket none of its leads is called
 * whatever this says - the card says so. AUTO-CALLS.md, "When a lead is called".
 */
function CallsCard({
  calls,
  aiAgent,
  autoCalls,
  onChanged,
  bucketName,
}: {
  calls: AdminConfig['calls'];
  aiAgent: AdminConfig['aiAgent'];
  autoCalls: boolean;
  onChanged: () => Promise<void>;
  bucketName: string | null;
}) {
  const name = aiAgent.bucket.name;
  return (
    <SwitchCard
      title={bucketTitle('Calls', bucketName)}
      meta="Whether its leads are called"
      row="Calls"
      on={calls.on}
      state={callsState(calls, aiAgent, autoCalls)}
      ask={calls.on ? 'Switch calls off?' : 'Switch calls on?'}
      consequence={
        calls.on
          ? `None of the ${name} leads is called until calls are on again. A call already going finishes.`
          : `${name} leads are called again - those already waiting after every bucket's new leads.`
      }
      onSwitch={(on) => setBucketCalls(aiAgent.bucket.key, on)}
      onChanged={onChanged}
    />
  );
}

/** The automated call's settings, as the call reads them - T24. */
function CallSettingsCard({ settings, named }: { settings: AdminConfig['callSettings']; named: boolean }) {
  const rows: [string, string][] = [
    ['Automated calls', settings.on ? 'On' : 'Off'],
    ['Calls between', `${clockText(settings.startMinute)} - ${clockText(settings.endMinute)}`],
    ['Time zone', settings.timeZone],
    ['Days', daysText(settings.days)],
    ['First call', `${minutesText(settings.waitMinutes)} after the first text`],
    ['Calls at once', `${settings.callsPerPerson} for each person free`],
    ['A yes rings people for', `${settings.ringSeconds} seconds`],
    ['A lead on hold rings for', `${settings.offerRingSeconds} seconds`],
    ['On hold at most', minutesText(settings.holdMaxMinutes)],
    ['Call-back number', settings.callbackNumber ? formatPhone(settings.callbackNumber) : '-'],
  ];
  return (
    <section className="card table-card">
      <header className="card-head">
        <h2 className="card-head__title">Call settings</h2>
        <span className="card-head__meta">{sharedMeta('The automated call', named)}</span>
      </header>
      <dl className="kv">
        {rows.map(([label, value]) => (
          <div key={label} className="kv__row">
            <dt>{label}</dt>
            <dd className="tabular">{value}</dd>
          </div>
        ))}
      </dl>
      {/* AUTO_CALLS is an environment variable, set on the server - not a setting a migration changes. */}
      {!settings.on && <p className="card-note">Off until AUTO_CALLS is on and calling is set up.</p>}
    </section>
  );
}
