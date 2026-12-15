/**
 * The words the Lists screens show for a list's values - docs/CALL-LISTS.md (C20).
 * One copy, for the Lists page, the upload and a list's own page (C21).
 */
import type { LineFault, LineName, ListAction, ListState, ListSummary, SetAsideReason } from '../../api/call-lists';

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

/** As "Set aside" shows them. */
export const SET_ASIDE_LABEL: Record<SetAsideReason, string> = {
  dnc: 'DNC',
  bad_number: 'Bad number',
  duplicate: 'Duplicate',
  already_lead: 'Already a lead',
  other_list: 'In another list',
};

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
    case 'invalid_caller_name':
      return "The caller's name must be 1 to 50 characters.";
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
