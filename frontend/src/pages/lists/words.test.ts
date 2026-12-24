/**
 * The list customer's page in words: a call of theirs back (E09), and a rep's
 * call to them (E11), beside the robot's calls, and its records in their history.
 */
import { describe, expect, it } from 'vitest';
import { historyText, listCallText } from './words';

const robot = { keyPressed: null, scriptResult: null, outcome: null, agent: null } as const;

describe("a call in a list customer's calls", () => {
  it.each<[string, Parameters<typeof listCallText>[0], string]>([
    ['the robot pressing on', { ...robot, keyPressed: '1', scriptResult: 'transferred', agent: 'Maya Chen' }, 'Pressed 1 · taken by Maya Chen'],
    ['their call back, ringing', { ...robot, direction: 'inbound' }, 'Called us · ringing'],
    ['their call back, nobody free', { ...robot, direction: 'inbound', outcome: 'missed' }, 'Called us · nobody free'],
    ['their call back, taken', { ...robot, direction: 'inbound', outcome: 'answered', agent: 'Maya Chen' }, 'Called us · taken by Maya Chen'],
    // A rep called them from their page (E11).
    ['a rep calling them, ringing', { ...robot, direction: 'outbound', agent: 'Maya Chen' }, 'Called by Maya Chen · calling now'],
    ['a rep calling them, answered', { ...robot, direction: 'outbound', outcome: 'answered', agent: 'Maya Chen' }, 'Called by Maya Chen · answered'],
    ['a rep calling them, no answer', { ...robot, direction: 'outbound', outcome: 'no_answer', agent: 'Maya Chen' }, 'Called by Maya Chen · no answer'],
    ['a rep calling them, a machine', { ...robot, direction: 'outbound', outcome: 'voicemail', agent: 'Maya Chen' }, 'Called by Maya Chen · a machine answered'],
  ])('%s', (_, call, words) => {
    expect(listCallText(call)).toBe(words);
  });
});

describe('their call back in their history (E09)', () => {
  it.each([
    ['call.incoming', {}, 'Called us'],
    ['call.incoming', { because: 'list_call_under_way' }, 'Called us · while our call was under way'],
    ['call.missed', { because: 'no_agent' }, 'Called us · nobody free'],
    ['call.taken', {}, 'Called us · taken by a rep'],
  ])('%s %j', (action, detail, words) => {
    expect(historyText({ action, detail })).toBe(words);
  });
});
