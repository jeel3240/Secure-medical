import { arrivalGrants, mayCall, mayText, PERMISSION_SOURCES, SOURCE_GRANTS } from './permissions';

describe('who may be texted or called', () => {
  it('a text needs a text grant, a call a call grant', () => {
    expect(mayText([{ kind: 'text' }], false)).toBe(true);
    expect(mayText([{ kind: 'call' }], false)).toBe(false);
    expect(mayCall([{ kind: 'call' }], false)).toBe(true);
    expect(mayCall([{ kind: 'text' }], false)).toBe(false);
  });

  it('no grants, nothing', () => {
    expect(mayText([], false)).toBe(false);
    expect(mayCall([], false)).toBe(false);
  });

  it('the DNC list says no to both, whatever was granted', () => {
    const both = [{ kind: 'call' as const }, { kind: 'text' as const }];
    expect(mayText(both, true)).toBe(false);
    expect(mayCall(both, true)).toBe(false);
  });
});

describe('what each event grants', () => {
  it('EZ Texting both; an upload and a call to us a call; a 2 a text', () => {
    expect(SOURCE_GRANTS).toEqual({
      ezt_arrival: ['call', 'text'],
      list_upload: ['call'],
      pressed_2: ['text'],
      called_us: ['call'],
    });
    expect(Object.keys(SOURCE_GRANTS).sort()).toEqual([...PERMISSION_SOURCES].sort());
  });

  it('an arrival a call made is someone who called us; any other came from EZ Texting', () => {
    expect(arrivalGrants('called_in')).toEqual({ source: 'called_us', kinds: ['call'] });
    expect(arrivalGrants('WebInterface')).toEqual({ source: 'ezt_arrival', kinds: ['call', 'text'] });
    expect(arrivalGrants(null)).toEqual({ source: 'ezt_arrival', kinds: ['call', 'text'] });
  });
});
