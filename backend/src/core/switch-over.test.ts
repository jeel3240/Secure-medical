import { checkpointTime, fromBefore, movedLately, MOVED_LATELY_MS, SWITCH_OVER_BATCH } from './switch-over';

describe('checkpointTime', () => {
  it('reads the ISO time the old poller wrote', () => {
    expect(checkpointTime('2026-11-30T18:04:05.000Z')?.toISOString()).toBe('2026-11-30T18:04:05.000Z');
  });

  it('is null with no checkpoint, or one that is not a time', () => {
    expect(checkpointTime(null)).toBeNull();
    expect(checkpointTime('')).toBeNull();
    expect(checkpointTime('soon')).toBeNull();
  });
});

describe('fromBefore', () => {
  const checkpoint = new Date('2026-11-30T18:04:05.000Z');

  it('a contact created before the checkpoint is from before', () => {
    expect(fromBefore('2026-11-30T18:04:04Z', checkpoint)).toBe(true);
  });

  it('one created exactly at it too - the old poller took that one in', () => {
    expect(fromBefore('2026-11-30T18:04:05Z', checkpoint)).toBe(true);
  });

  it('one created after it is not: the old poller had not read it', () => {
    expect(fromBefore('2026-11-30T18:04:06Z', checkpoint)).toBe(false);
    expect(fromBefore('2026-11-30T18:04:05.001Z', checkpoint)).toBe(false);
  });

  it('with no checkpoint, everyone is', () => {
    expect(fromBefore('2099-01-01T00:00:00Z', null)).toBe(true);
  });

  it('a createdAt that is not a time is - moved, never texted by mistake', () => {
    expect(fromBefore('', checkpoint)).toBe(true);
    expect(fromBefore('yesterday', checkpoint)).toBe(true);
  });
});

describe('SWITCH_OVER_BATCH', () => {
  it('keeps the moves to half the account\'s 200 requests a minute, at two a move every 30 seconds', () => {
    expect(SWITCH_OVER_BATCH * 2 * 2).toBeLessThanOrEqual(100);
  });
});

describe('movedLately', () => {
  const now = Date.parse('2026-12-05T18:00:00Z');

  it('a move under ten minutes old is - the list may still show it undone', () => {
    expect(movedLately(now, now)).toBe(true);
    expect(movedLately(now - 30_000, now)).toBe(true);
    expect(movedLately(now - MOVED_LATELY_MS + 1, now)).toBe(true);
  });

  it('one ten minutes old or more is not: someone still listed is moved again', () => {
    expect(movedLately(now - MOVED_LATELY_MS, now)).toBe(false);
    expect(movedLately(now - 3_600_000, now)).toBe(false);
  });

  it('never moved is not', () => {
    expect(movedLately(undefined, now)).toBe(false);
  });
});
