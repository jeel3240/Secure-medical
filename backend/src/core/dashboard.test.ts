import { rankAgents, SERI_GROUP_OF, seriSummary, soldRate, type AgentNumbers } from './dashboard';

const agent = (name: string, sold: number, talkedTo: number, callsMade = 0): AgentNumbers => ({
  agentId: name.length,
  name,
  sold,
  talkedTo,
  callsMade,
});

describe('the leaderboard order', () => {
  it('puts the most sold first', () => {
    const order = rankAgents([agent('Ava', 1, 5), agent('Maya', 3, 9), agent('Leo', 2, 7)]).map((a) => a.name);
    expect(order).toEqual(['Maya', 'Leo', 'Ava']);
  });

  it('at the same number sold, the better rate first - two of six beats two of ten', () => {
    const order = rankAgents([agent('Leo', 2, 10), agent('Sam', 2, 6)]).map((a) => a.name);
    expect(order).toEqual(['Sam', 'Leo']);
  });

  it('with nobody sold, the most talked to first, then by name', () => {
    const order = rankAgents([agent('Zoe', 0, 3), agent('Eli', 0, 3), agent('Noah', 0, 4), agent('Bea', 0, 0)]).map((a) => a.name);
    expect(order).toEqual(['Noah', 'Eli', 'Zoe', 'Bea']);
  });

  it('leaves the list it was given as it was', () => {
    const given = [agent('Ava', 1, 5), agent('Maya', 3, 9)];
    rankAgents(given);
    expect(given.map((a) => a.name)).toEqual(['Ava', 'Maya']);
  });

  it('a rate is 0 with nobody talked to, never NaN', () => {
    expect(soldRate({ sold: 1, talkedTo: 0 })).toBe(0);
    expect(soldRate({ sold: 2, talkedTo: 8 })).toBe(0.25);
  });
});

describe("Seri's calls", () => {
  it('splits the calls made into answered, voicemail and no answer', () => {
    const s = seriSummary({ voicemail_left: 18, unanswered: 9, transferred: 6, callback_booked: 5, link_sent: 4, not_interested: 3, hung_up: 1 });
    expect([s.made, s.answered, s.voicemail, s.noAnswer]).toEqual([46, 19, 18, 9]);
  });

  it('what happened on an answered call adds up to the answered calls', () => {
    const s = seriSummary({ transferred: 2, transfer_missed: 1, callback_booked: 3, link_sent: 1, not_interested: 1, opted_out: 1, hung_up: 2, no_response: 1, voicemail_left: 4 });
    const sum = Object.values(s.outcomes).reduce((a, b) => a + b, 0);
    expect(sum).toBe(s.answered);
    expect(s.outcomes).toEqual({ transferred: 2, transferMissed: 1, callbackBooked: 3, linkSent: 1, notInterested: 2, hungUp: 3 });
  });

  it('leaves out a call Twilio never placed, and a result it does not know', () => {
    const s = seriSummary({ not_placed: 5, something_new: 2, transferred: 1 });
    expect([s.made, s.answered]).toEqual([1, 1]);
  });

  it('is all zeros with no calls', () => {
    const s = seriSummary({});
    expect([s.made, s.answered, s.voicemail, s.noAnswer]).toEqual([0, 0, 0, 0]);
  });

  it('places every result the calls table allows - its check, migration 014 and 022', () => {
    // The column's check, as migrations 014 and 022 wrote it, but not_placed.
    const allowed = ['transferred', 'transfer_missed', 'link_sent', 'not_interested', 'opted_out', 'no_response', 'voicemail_left', 'hung_up', 'unanswered', 'callback_booked'];
    expect(Object.keys(SERI_GROUP_OF).sort()).toEqual([...allowed].sort());
  });
});
