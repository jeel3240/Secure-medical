/**
 * The words the Lists screens show for a list's values - docs/CALL-LISTS.md (C20).
 * One copy, for the Lists page, the upload and a list's own page (C21).
 */
import {
  LIST_RESULTS,
  SET_ASIDE_REASONS,
  type CustomerStatus,
  type FormLinkState,
  type ListCustomerCall,
  type ListCustomerPage,
  type LineFault,
  type LineName,
  type ListAction,
  type ListCustomerRow,
  type ListResult,
  type ListState,
  type ListSummary,
  type ResultColumn,
  type ResultFilter,
  type SetAsideReason,
} from '../../api/call-lists';

export const STATE_LABEL: Record<ListState, string> = {
  draft: 'Draft',
  calling: 'Calling',
  paused: 'Paused',
  done: 'Done',
  cancelled: 'Cancelled',
};

export const STATE_TONE: Record<ListState, 'neutral' | 'navy' | 'success' | 'muted' | 'warning'> = {
  draft: 'neutral',
  calling: 'success',
  paused: 'warning',
  done: 'navy',
  cancelled: 'muted',
};

/** The moves a list in each state can make - `MOVES`, backend/src/core/call-lists.ts. */
export const MOVES_FROM: Record<ListState, ListAction[]> = {
  draft: ['start', 'cancel'],
  calling: ['pause'],
  paused: ['resume'],
  done: [],
  cancelled: [],
};

export const ACTION_LABEL: Record<ListAction, string> = { start: 'Start', pause: 'Pause', resume: 'Resume', cancel: 'Cancel list' };

/**
 * The moves that ask first: starting rings customers, cancelling is for good.
 * Pause does not - a list must stop at once - nor Resume, which undoes a pause
 * (C20; C21's page the same).
 */
export const ASKS_FIRST: Partial<Record<ListAction, { title: string; body: string; label: string; danger?: boolean }>> = {
  start: { title: 'Start this list?', body: 'Its customers are called from now on, within the calling hours.', label: 'Start' },
  cancel: { title: 'Cancel this list?', body: 'It is kept, and never called. A cancelled list cannot start again.', label: 'Cancel list', danger: true },
};

/** What a refused move says, by its code. */
export function moveRefusalText(code: string, message: string): string {
  if (code === 'lists_off') return 'List calls are off on this server, so a list cannot start or resume.';
  if (code === 'wrong_state') return 'The list has moved on since this page loaded. It now shows where it is.';
  return message;
}

/** As "Set aside" shows them. */
export const SET_ASIDE_LABEL: Record<SetAsideReason, string> = {
  dnc: 'DNC',
  bad_number: 'Bad number',
  duplicate: 'Duplicate',
  already_lead: 'Already a lead',
  other_list: 'In another list',
};

/** Each result, as a customer's Result shows it - "The results". */
export const RESULT_LABEL: Record<ListResult, string> = {
  reached: 'Reached',
  form_sent: 'Form sent',
  form_filled: 'Form filled',
  not_reached: 'Not reached',
  stopped_dnc: 'Stopped · DNC',
  stopped_lead: 'Stopped · became a lead',
};

/** Each status, as a customer's shows it. */
export const STATUS_LABEL: Record<CustomerStatus, string> = { sms: 'SMS', email: 'Email', remove: 'Remove from list' };

/** A customer's Result: the reason it was set aside, its result, or still to call. */
export function resultText(customer: Pick<ListCustomerRow, 'result' | 'setAside'>): string {
  if (customer.setAside) return `Set aside · ${SET_ASIDE_LABEL[customer.setAside]}`;
  return customer.result ? RESULT_LABEL[customer.result] : 'To call';
}

/** The Result filter's choices, in its order: to call, each result, each reason set aside. */
export const RESULT_FILTER_OPTIONS: { value: ResultFilter; label: string }[] = [
  { value: 'to_call', label: 'To call' },
  ...LIST_RESULTS.map((r) => ({ value: r, label: RESULT_LABEL[r] })),
  ...SET_ASIDE_REASONS.map((r) => ({ value: r, label: `Set aside · ${SET_ASIDE_LABEL[r]}` })),
];

/** Each line's name, and when it is said or sent - "The lines". */
export const LINES: Record<LineName, { label: string; when: string }> = {
  message: { label: 'Message', when: 'A person answers' },
  ask: { label: 'Ask', when: 'After the message, and once more after silence' },
  formSent: { label: 'Form sent', when: 'After 2' },
  voicemail: { label: 'Voicemail', when: 'A machine answers, not on the last try' },
  lastVoicemail: { label: 'Last voicemail', when: 'A machine answers on the last try' },
  goodbye: { label: 'Goodbye', when: 'No key after the ask was said twice' },
  formText: { label: 'Form text', when: 'The text after 2' },
};

/** What a line's fault says - `invalid_lines`, `checkLines`. */
export function lineFaultText(fault: LineFault): string {
  switch (fault) {
    case 'empty':
      return 'is empty.';
    case 'too_long':
      return 'is over 500 characters.';
    case 'unknown_placeholder':
      return 'holds a {…} that is not {caller_name}, {first_name}, {product}, {next_call} or {link}.';
    case 'form_text_no_link':
      return 'must hold {link}.';
    case 'form_text_placeholder':
      return 'can hold {link} and no other {…}.';
    case 'form_text_too_long':
      return 'is too long for one text once the link is in it.';
    case 'link_elsewhere':
      return 'cannot hold {link} - only the form text can.';
    case 'ask_keys':
      return 'must name both keys, 1 and 2.';
  }
}

/** What an upload's refusal says - the file's own fault, with its line, or the form's. */
export function uploadFaultText(code: string, line?: number): string {
  const at = line ? ` (line ${line})` : '';
  switch (code) {
    case 'not_csv':
      return `This file cannot be read as a CSV${line ? ` - a quote opened on line ${line} is never closed` : ''}.`;
    case 'empty':
      return 'The file has no rows.';
    case 'no_phone_column':
      return 'The file has no Phone column.';
    case 'no_first_name_column':
      return 'The file has no First Name column.';
    case 'too_many_rows':
      return 'The file has more than 100,000 rows.';
    case 'value_too_long':
      return `A value is over 500 characters${at}.`;
    case 'too_large':
      return 'The file is over 20 MB.';
    case 'invalid_name':
      return "The list's name must be 1 to 100 characters.";
    case 'unknown_bucket':
      return 'Choose a bucket.';
    default:
      return `This file cannot be stored${at}.`;
  }
}

const count = (n: number) => n.toLocaleString('en-US');

/** A list's progress, in words: what is left to call, each result that has happened, and how many were set aside. */
export function progressParts(list: ListSummary): string[] {
  const { results: r } = list;
  const setAside = Object.values(list.setAside).reduce((sum, n) => sum + n, 0);
  const parts: [number, string][] = [
    [r.reached, 'reached'],
    [r.formSent, 'form sent'],
    [r.formFilled, 'form filled'],
    [r.notReached, 'not reached'],
    [r.stoppedDnc + r.stoppedLead, 'stopped'],
    [setAside, 'set aside'],
  ];
  return [`${count(list.toCall)} to call`, ...parts.filter(([n]) => n > 0).map(([n, words]) => `${count(n)} ${words}`)];
}

/** Each status customers chose, with its count - none when nobody has one yet. */
export function statusParts(list: ListSummary): string[] {
  const s = list.statuses;
  return (
    [
      [s.sms, 'SMS'],
      [s.email, 'Email'],
      [s.remove, 'Remove'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, label]) => `${label} ${count(n)}`);
}

/** The reasons rows were set aside, each with its count - for the check after an upload. */
export function setAsideParts(list: ListSummary): { reason: SetAsideReason; label: string; count: number }[] {
  return (Object.keys(SET_ASIDE_LABEL) as SetAsideReason[])
    .map((reason) => ({ reason, label: SET_ASIDE_LABEL[reason], count: list.setAside[reason] ?? 0 }))
    .filter((p) => p.count > 0);
}

/** The form's link, as the customer's page shows it (C22). */
export const FORM_STATE_LABEL: Record<FormLinkState, string> = { sent: 'Sent', filled: 'Filled', expired: 'Expired' };

/** A form text's state. */
export const TEXT_STATE_LABEL: Record<ListCustomerPage['texts'][number]['state'], string> = {
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Refused by EZ Texting',
  blocked: 'Not sent · on the DNC list',
};

/** How a call ended when no key or result says more - Twilio's outcome. */
const CALL_OUTCOME: Record<string, string> = {
  answered: 'Answered',
  voicemail: 'A machine answered',
  no_answer: 'No answer',
  busy: 'Busy',
  failed: 'Failed',
  canceled: 'Cancelled',
};

/** A list call in words: the key pressed and what came of it, else how it ended (C22). */
export function listCallText(call: Pick<ListCustomerCall, 'keyPressed' | 'scriptResult' | 'outcome' | 'agent'> & { direction?: ListCustomerCall['direction'] }): string {
  // They rang us (E09): rung to every rep who was free.
  if (call.direction === 'inbound') {
    if (call.outcome === null) return 'Called us · ringing';
    if (call.outcome === 'missed') return 'Called us · nobody free';
    return call.agent ? `Called us · taken by ${call.agent}` : 'Called us';
  }
  // A rep called them from their page (E11).
  if (call.direction === 'outbound') {
    const by = `Called by ${call.agent ?? 'a rep'}`;
    if (call.outcome === null) return `${by} · calling now`;
    return `${by} · ${(CALL_OUTCOME[call.outcome] ?? call.outcome).toLowerCase()}`;
  }
  if (call.keyPressed === '2') return 'Pressed 2 · form text';
  if (call.keyPressed === '1') {
    if (call.scriptResult === 'transferred') return `Pressed 1 · taken by ${call.agent ?? 'a rep'}`;
    if (call.scriptResult === 'transfer_missed') return 'Pressed 1 · nobody took it';
    if (call.scriptResult === 'hung_up') return 'Pressed 1 · hung up';
    return 'Pressed 1';
  }
  switch (call.scriptResult) {
    case 'voicemail_left':
      return 'Voicemail left';
    case 'no_response':
      return 'Answered · no key pressed';
    case 'hung_up':
      return 'Hung up';
    case 'unanswered':
      return 'No answer';
  }
  if (call.outcome === null) return 'Calling now';
  return CALL_OUTCOME[call.outcome] ?? call.outcome;
}

/** What one record naming a list customer says, in their history (C22). Who did it is shown beside it. */
export function historyText(entry: { action: string; detail: Record<string, unknown> }): string {
  const d = entry.detail;
  switch (entry.action) {
    case 'call.started':
      return 'Call placed';
    // Their call back (E09).
    case 'call.incoming':
      return d.because === 'list_call_under_way' ? 'Called us · while our call was under way' : 'Called us';
    case 'call.missed':
      return 'Called us · nobody free';
    case 'call.taken':
      return 'Called us · taken by a rep';
    case 'call.ended':
      if (d.reason === 'not_placed' || d.reason === 'no_webhook') return 'Call not placed';
      if (d.reason === 'twilio_refused') return 'Call refused by Twilio';
      return `Call ended · ${(CALL_OUTCOME[String(d.outcome)] ?? String(d.outcome ?? '')).toLowerCase()}`;
    case 'call.refused':
      return 'Call refused';
    case 'call.answered_by':
      return d.answeredBy === 'machine' ? 'A machine answered' : d.answeredBy === 'human' ? 'A person answered' : 'Answered';
    case 'list_call.pressed':
      return `Pressed ${String(d.key)}`;
    case 'call.held':
      return 'On hold, waiting for a rep';
    case 'call.transferred':
      return 'Taken by a rep';
    case 'call.recorded':
      return 'Call recorded';
    case 'call.transcribed':
      return 'Transcript ready';
    case 'call.transcript_failed':
      return 'Transcript failed';
    case 'list_customer.form_sent':
      return d.confirmed === false ? "Form's text sent · not confirmed" : "Form's text sent";
    case 'list_customer.form_failed':
      return "Form's text refused by EZ Texting";
    case 'list_customer.form_filled':
      return 'Form filled in';
    case 'list_customer.form_refused':
      return d.why === 'expired' ? 'Form refused · link expired' : 'Form refused · too many submissions';
    case 'list_customer.settled': {
      const result = typeof d.result === 'string' && d.result in RESULT_LABEL ? ` · ${RESULT_LABEL[d.result as ListResult]}` : '';
      return `Try ${String(d.tries)} counted${result}`;
    }
    case 'list_customer.stopped':
      return d.why === 'dnc' ? 'Stopped · on the DNC list' : d.why === 'lead' ? 'Stopped · became a lead' : 'Stopped · no tries left';
    case 'list_customer.note_added':
      return 'Note added';
    case 'list_customer.status_set': {
      const to = typeof d.to === 'string' && d.to in STATUS_LABEL ? STATUS_LABEL[d.to as CustomerStatus] : String(d.to);
      const from = typeof d.from === 'string' && d.from in STATUS_LABEL ? ` · was ${STATUS_LABEL[d.from as CustomerStatus]}` : '';
      return `Status set · ${to}${from}`;
    }
    case 'list_customer.email_checked':
      return `Email confirmed · ${String(d.email)}`;
    case 'list_customer.details_saved': {
      const fields = d.changed && typeof d.changed === 'object' ? Object.keys(d.changed as object) : [];
      const saved = fields.length > 0 ? `Details saved · ${fields.join(', ')}` : 'Details saved';
      // Seri's, on a call to us (F15): nobody's name on the line, so where it came from.
      return d.by === 'seri' ? `${saved} · from Seri's call` : saved;
    }
    case 'dnc.blocked':
      return 'Number put on the DNC list';
    default:
      return entry.action.replace(/[._]/g, ' ');
  }
}

/** The results file's columns, grouped as `CALL-LISTS.md`, "The results", lists them - the download's picker (C30). */
export const RESULT_COLUMN_GROUPS: { title: string; columns: readonly ResultColumn[] }[] = [
  { title: 'From the file', columns: ['customer_id', 'first_name', 'phone', 'email', 'product'] },
  { title: 'The outcome', columns: ['result', 'tries', 'last_call', 'form_sent', 'form_filled'] },
  { title: 'The answer', columns: ['status', 'status_by', 'status_at'] },
  {
    title: 'The newest details',
    columns: ['details_phone', 'details_email', 'street', 'apt', 'city', 'state', 'zip', 'details_from', 'details_at', 'email_confirmed_by', 'email_confirmed_at'],
  },
  { title: 'DNC', columns: ['on_dnc'] },
];
