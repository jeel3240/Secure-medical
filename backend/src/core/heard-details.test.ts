import { customerEmail, heardIsHeld, leadFill, type Heard } from './heard-details';
import type { LeadDetails } from './lead-details';

const EMPTY: LeadDetails = { firstName: null, lastName: null, email: null };
const ANA: LeadDetails = { firstName: 'Ana', lastName: null, email: null };
const heard = (field: Heard['field'], value: string, confirmed = false): Heard => ({ field, value, confirmed });

describe('whether what she heard is the held person\'s (F15)', () => {
  it('no name held, none heard, or the same one - case and spaces aside', () => {
    expect(heardIsHeld(null, 'Mark')).toBe(true);
    expect(heardIsHeld('Ana', null)).toBe(true);
    expect(heardIsHeld('Ana', ' ana ')).toBe(true);
  });

  it('another name heard: not theirs', () => {
    expect(heardIsHeld('Ana', 'Mark')).toBe(false);
  });
});

describe('a lead\'s empty field filled from what she heard (F15)', () => {
  it('an empty first name, as heard - a name is never read back', () => {
    expect(leadFill(EMPTY, heard('first_name', 'Ben'), 'Ben')).toEqual({ firstName: 'Ben' });
  });

  it('a field that holds a value is never filled - the heard one stays in what she heard', () => {
    expect(leadFill(ANA, heard('first_name', 'Anna'), 'Anna')).toEqual({});
    expect(leadFill({ ...ANA, email: 'ana@example.com' }, heard('email', 'other@example.com', true), null)).toEqual({});
  });

  it('an empty last name for the person we hold', () => {
    expect(leadFill(ANA, heard('last_name', 'Cole'), 'Ana')).toEqual({ lastName: 'Cole' });
    expect(leadFill(ANA, heard('last_name', 'Cole'), null)).toEqual({ lastName: 'Cole' });
  });

  it('an email only once read back and confirmed', () => {
    expect(leadFill(ANA, heard('email', 'ana@example.com'), null)).toEqual({});
    expect(leadFill(ANA, heard('email', 'ana@example.com', true), null)).toEqual({ email: 'ana@example.com' });
  });

  it('someone else on the line - "No, this is her husband, Mark": nothing more fills', () => {
    expect(leadFill(ANA, heard('last_name', 'Cole'), 'Mark')).toEqual({});
    expect(leadFill(ANA, heard('email', 'mark@example.com', true), 'Mark')).toEqual({});
  });

  it('only what an agent could have typed: no email of another shape, no name too long', () => {
    expect(leadFill(ANA, heard('email', 'ana at example', true), null)).toEqual({});
    expect(leadFill(EMPTY, heard('first_name', 'a'.repeat(101)), null)).toEqual({});
  });

  it('a number heard fills nothing', () => {
    expect(leadFill(EMPTY, heard('callback_number', '+15550001234', true), null)).toEqual({});
  });
});

describe('a list customer\'s new email from what she heard (F15)', () => {
  const held = { firstName: 'Ana', newestEmail: 'ana@example.com' };

  it('a confirmed email that differs from the newest: theirs, new', () => {
    expect(customerEmail(heard('email', 'ana.cole@example.com', true), held, null)).toBe('ana.cole@example.com');
    expect(customerEmail(heard('email', 'ana@example.com', true), { firstName: null, newestEmail: null }, null)).toBe('ana@example.com');
  });

  it('the same as the newest - case aside: none', () => {
    expect(customerEmail(heard('email', 'ANA@example.com', true), held, null)).toBeNull();
  });

  it('not confirmed, not an email, or of another shape: none', () => {
    expect(customerEmail(heard('email', 'new@example.com'), held, null)).toBeNull();
    expect(customerEmail(heard('first_name', 'Ana', true), held, null)).toBeNull();
    expect(customerEmail(heard('email', 'new at example', true), held, null)).toBeNull();
  });

  it('someone else on the line: none', () => {
    expect(customerEmail(heard('email', 'mark@example.com', true), held, 'Mark')).toBeNull();
  });
});
