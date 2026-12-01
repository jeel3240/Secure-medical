/**
 * Who an arrival is - B22, docs/BUCKETS.md. One test per row of each of its
 * tables and per decision of 2026-11-27, then the order when several hold.
 * "Here" is the bucket the person arrives in - weight loss, unless a test says.
 */
import { decideArrival, type ArrivalDecision, type ArrivalFacts } from './arrivals';

/** Someone known: antibiotics' questions finished, nobody on them, never closed - nothing in the way. */
const KNOWN: ArrivalFacts = {
  newPerson: false,
  blocked: false,
  optedOut: false,
  newest: { here: false, suppressed: false },
  open: null,
  review: null,
  agentHolds: false,
  openCallback: false,
  disposition: null,
};
const NEW: ArrivalFacts = { ...KNOWN, newPerson: true, newest: null };

const known = (over: Partial<ArrivalFacts>) => decideArrival({ ...KNOWN, ...over });
const closed = (value: string, reason: 'sold' | 'not_interested' | 'wrong_number' | null, inForce = true) =>
  known({ disposition: { value, reason, inForce } });

const STARTED: ArrivalDecision = { result: 'started', createLead: false, conversation: 'open', expireOpen: false, blockNumber: false };
/** Nothing done but the arrival itself. */
const only = (result: ArrivalDecision['result']): ArrivalDecision => ({ result, createLead: false, conversation: null, expireOpen: false, blockNumber: false });

describe('a new person', () => {
  it('saved, with their first conversation here, its first question sent', () => {
    expect(decideArrival(NEW)).toEqual({ result: 'started', createLead: true, conversation: 'open', expireOpen: false, blockNumber: false });
  });

  it('on the DNC list: saved, with a suppressed conversation - nothing sent - and the block left as it is', () => {
    expect(decideArrival({ ...NEW, blocked: true })).toEqual({ result: 'blocked', createLead: true, conversation: 'suppressed', expireOpen: false, blockNumber: false });
  });

  it('opted out in EZ Texting: the same, and the number blocked', () => {
    expect(decideArrival({ ...NEW, optedOut: true })).toEqual({ result: 'blocked', createLead: true, conversation: 'suppressed', expireOpen: false, blockNumber: true });
  });

  it('opted out and on the list already: not blocked again - the live block keeps its reason', () => {
    expect(decideArrival({ ...NEW, optedOut: true, blocked: true }).blockNumber).toBe(false);
  });
});

describe('BUCKETS.md, "Active in one bucket at a time" - when a person arrives in a new bucket', () => {
  describe('their other bucket active: held - nothing sent, Needs review · 2 buckets', () => {
    it('its text questions open', () => {
      expect(known({ open: { here: false, pastExpiry: false } })).toEqual(only('held'));
    });

    it('an agent holding them', () => {
      expect(known({ agentHolds: true })).toEqual(only('held'));
    });

    it('an open callback', () => {
      expect(known({ openCallback: true })).toEqual(only('held'));
    });

    it('a conversation in review - holding them now, where before a review was no bar (decision 2)', () => {
      expect(known({ review: { here: false } })).toEqual(only('held'));
    });
  });

  it('finished or expired - neither open: the new bucket starts, its first question, then its automated call', () => {
    expect(known({})).toEqual(STARTED);
  });

  it('their open questions past their expiry: counted as expired - expired first, then started', () => {
    expect(known({ open: { here: false, pastExpiry: true } })).toEqual({ ...STARTED, expireOpen: true });
  });

  it('on the DNC list: nothing, ever - the arrival only', () => {
    expect(known({ blocked: true })).toEqual(only('blocked'));
  });

  it('opted out in EZ Texting: nothing, and the number blocked', () => {
    expect(known({ optedOut: true })).toEqual({ ...only('blocked'), blockNumber: true });
  });

  it('their newest conversation suppressed, the block since released: still nothing - a suppressed number gets nothing, ever', () => {
    expect(known({ newest: { here: false, suppressed: true } })).toEqual(only('blocked'));
  });
});

describe('BUCKETS.md, "A closed lead joins a new bucket"', () => {
  it('Closed as Sold: the new bucket starts', () => {
    expect(closed('closed', 'sold')).toEqual(STARTED);
  });

  it('Closed as Wrong number: nothing - the phone is not that person', () => {
    expect(closed('closed', 'wrong_number')).toEqual(only('wrong_number'));
  });

  it('Closed as Not interested: the new bucket starts - they said no to one product', () => {
    expect(closed('closed', 'not_interested')).toEqual(STARTED);
  });

  it('decision 5 - Closed from before B04, no reason: the new bucket starts', () => {
    expect(closed('closed', null)).toEqual(STARTED);
  });

  it('decision 5 - the retired `wrong_number` value: nothing', () => {
    expect(closed('wrong_number', null)).toEqual(only('wrong_number'));
  });

  it('the retired values for a sale and a no: the new bucket starts', () => {
    expect([closed('sold', null), closed('not_interested', null)]).toEqual([STARTED, STARTED]);
  });

  it('a wrong number no longer in force - its conversation since followed by another: decided as anyone else', () => {
    expect(closed('closed', 'wrong_number', false)).toEqual(STARTED);
    expect(closed('wrong_number', null, false)).toEqual(STARTED);
  });

  it('DNC as the newest outcome, its block since released by START: no bar of its own', () => {
    expect(known({ disposition: { value: 'dnc', reason: null, inForce: true } })).toEqual(STARTED);
  });
});

describe('the same bucket again - a re-delivery', () => {
  it('its questions open: mid-flow - already answering them', () => {
    expect(known({ newest: { here: true, suppressed: false }, open: { here: true, pastExpiry: false } })).toEqual(only('mid_flow'));
  });

  it('its questions open but past their expiry: expired first, then a new conversation here', () => {
    expect(known({ newest: { here: true, suppressed: false }, open: { here: true, pastExpiry: true } })).toEqual({ ...STARTED, expireOpen: true });
  });

  it('finished, nobody on them: a new conversation here - sent again, they are new again', () => {
    expect(known({ newest: { here: true, suppressed: false } })).toEqual(STARTED);
  });

  it('this bucket already in hand - an agent holding them, a callback, or its review: mid-flow, not held - one bucket, so no "2 buckets", and not made new', () => {
    const here = { newest: { here: true, suppressed: false } };
    expect(known({ ...here, agentHolds: true })).toEqual(only('mid_flow'));
    expect(known({ ...here, openCallback: true })).toEqual(only('mid_flow'));
    expect(known({ ...here, review: { here: true } })).toEqual(only('mid_flow'));
  });

  it('in hand here but in review in another bucket: held - active elsewhere too', () => {
    expect(known({ newest: { here: true, suppressed: false }, agentHolds: true, review: { here: false } })).toEqual(only('held'));
  });

  it('an agent holding someone with no conversation at all (test data only): held, never started under them', () => {
    expect(known({ newest: null, agentHolds: true })).toEqual(only('held'));
  });
});

describe('decision 6 - two buckets in one read', () => {
  it('the lower id takes them; the other, read next, finds its questions open and holds them', () => {
    expect(decideArrival(NEW).result).toBe('started');
    // As B23 reads the facts again for the second bucket, the first's conversation open, not here.
    expect(known({ newest: { here: false, suppressed: false }, open: { here: false, pastExpiry: false } })).toEqual(only('held'));
  });
});

describe('switching a bucket on - everyone waiting, however long ago they arrived', () => {
  it('decided by the same rules: no fact of when they arrived', () => {
    expect([known({}).result, known({ blocked: true }).result, known({ open: { here: false, pastExpiry: false } }).result]).toEqual(['started', 'blocked', 'held']);
  });
});

describe('the order, when several hold', () => {
  it('blocked first - over a wrong number, mid-flow, active, a sale', () => {
    expect(
      known({
        blocked: true,
        disposition: { value: 'closed', reason: 'wrong_number', inForce: true },
        open: { here: true, pastExpiry: false },
        agentHolds: true,
      })
    ).toEqual(only('blocked'));
    expect(known({ newest: { here: false, suppressed: true }, disposition: { value: 'closed', reason: 'sold', inForce: true } })).toEqual(only('blocked'));
  });

  it('then a wrong number - over mid-flow and active', () => {
    expect(known({ disposition: { value: 'closed', reason: 'wrong_number', inForce: true }, open: { here: true, pastExpiry: false }, openCallback: true })).toEqual(only('wrong_number'));
  });

  it('then mid-flow - over active', () => {
    expect(known({ newest: { here: true, suppressed: false }, open: { here: true, pastExpiry: false }, agentHolds: true, review: { here: false } })).toEqual(only('mid_flow'));
  });

  it('then active - an open conversation past its expiry no bar, but an agent holding them is', () => {
    expect(known({ open: { here: false, pastExpiry: true }, agentHolds: true })).toEqual(only('held'));
  });

  it('a sale over nothing: started', () => {
    expect(known({ disposition: { value: 'closed', reason: 'sold', inForce: true }, open: { here: false, pastExpiry: true } })).toEqual({ ...STARTED, expireOpen: true });
  });
});

describe('someone known never gets a conversation row unless started - a placeholder would take the first bucket\'s replies', () => {
  it('held, blocked, a wrong number, mid-flow: no conversation, no lead', () => {
    const cases: Partial<ArrivalFacts>[] = [
      { agentHolds: true },
      { blocked: true },
      { optedOut: true },
      { newest: { here: false, suppressed: true } },
      { disposition: { value: 'closed', reason: 'wrong_number', inForce: true } },
      { newest: { here: true, suppressed: false }, open: { here: true, pastExpiry: false } },
    ];
    for (const over of cases) {
      const d = known(over);
      expect([d.result, d.conversation, d.createLead, d.expireOpen]).toEqual([d.result, null, false, false]);
    }
  });
});
