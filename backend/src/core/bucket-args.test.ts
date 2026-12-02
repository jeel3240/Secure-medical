import { noScriptNote, parseBucketArgs } from './bucket-args';

describe('parseBucketArgs - the bucket command (B34)', () => {
  it('reads calls on and off for a bucket', () => {
    expect(parseBucketArgs(['calls', 'antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
    expect(parseBucketArgs(['calls', 'antibiotics', 'off'])).toEqual({ which: 'calls', key: 'antibiotics', on: false });
  });

  it('takes the key in lower case, as keys are written', () => {
    expect(parseBucketArgs(['calls', 'Antibiotics', 'on'])).toEqual({ which: 'calls', key: 'antibiotics', on: true });
  });

  it('refuses anything else, so the usage is printed rather than a guess acted on', () => {
    for (const args of [
      [],
      ['calls'],
      ['calls', 'antibiotics'],
      ['calls', 'antibiotics', 'ON'],
      ['calls', 'antibiotics', 'yes'],
      ['calls', ' ', 'on'],
      ['texts', 'antibiotics', 'on'],
      ['calls', 'antibiotics', 'on', 'now'],
    ]) {
      expect(parseBucketArgs(args)).toBeNull();
    }
  });
});

describe('noScriptNote - who takes the calls just switched on (B44)', () => {
  const bucket = { key: 'example', scripted: false, aiAgentOn: false, packed: false };

  it('says nothing for a bucket with a robot script: the script takes its calls', () => {
    expect(noScriptNote({ ...bucket, scripted: true })).toBeNull();
    expect(noScriptNote({ ...bucket, scripted: true, aiAgentOn: true, packed: true })).toBeNull();
  });

  it("says its calls are Seri's when her switch is on for it and it has a pack (B53)", () => {
    expect(noScriptNote({ ...bucket, aiAgentOn: true, packed: true })).toBe("It has no robot script: its calls are Seri's, and her switch is on for it.");
  });

  it('says none of its leads is called while she is off for it, or it has no pack - and the command that switches her on', () => {
    const none = 'It has no robot script, so none of its leads is called until Seri is switched on for it: npm run ai-agent -- example on.';
    expect(noScriptNote(bucket)).toBe(none);
    expect(noScriptNote({ ...bucket, aiAgentOn: true })).toBe(none);
    expect(noScriptNote({ ...bucket, packed: true })).toBe(none);
  });
});
