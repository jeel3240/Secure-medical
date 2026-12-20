import { checkFormAnswers, checkRepDetails, FORM_LINK_LIFETIME, FORM_MAX_SUBMISSIONS, formLink, isFormCode, maskEmail, newFormCode, US_STATES } from './list-form';
import { FORM_CODE_LENGTH, linkLength } from './list-lines';

describe('a form code (C17)', () => {
  it('22 characters of base64url - letters, digits, - and _ - none of them padding', () => {
    const code = newFormCode();
    expect(code).toHaveLength(22);
    expect(FORM_CODE_LENGTH).toBe(22);
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('1,000 of them, all different', () => {
    expect(new Set(Array.from({ length: 1000 }, newFormCode)).size).toBe(1000);
  });

  it('isFormCode: that shape exactly, nothing else', () => {
    expect(isFormCode(newFormCode())).toBe(true);
    expect(isFormCode('a'.repeat(22))).toBe(true);
    expect(isFormCode('a'.repeat(21))).toBe(false);
    expect(isFormCode('a'.repeat(23))).toBe(false);
    expect(isFormCode(`${'a'.repeat(21)}=`)).toBe(false);
    expect(isFormCode(`${'a'.repeat(21)}/`)).toBe(false);
    expect(isFormCode(`${'a'.repeat(21)}+`)).toBe(false);
    expect(isFormCode(undefined)).toBe(false);
    expect(isFormCode(22)).toBe(false);
  });
});

describe("a customer's link", () => {
  it('the address, /f/, the code - a trailing slash not doubled', () => {
    const code = 'A'.repeat(22);
    expect(formLink('https://app.example.com', code)).toBe(`https://app.example.com/f/${code}`);
    expect(formLink('https://app.example.com/', code)).toBe(`https://app.example.com/f/${code}`);
  });

  it('as long as the lines were checked for (linkLength, C09)', () => {
    for (const base of ['https://app.example.com', 'https://app.example.com/']) {
      expect(formLink(base, newFormCode())).toHaveLength(linkLength(base));
    }
  });

  it('works a month', () => {
    expect(FORM_LINK_LIFETIME).toBe('1 month');
  });
});

describe('checkFormAnswers (C18)', () => {
  const sms = { contactBy: 'sms', phone: '(555) 555-0101' };
  const none = { phone: null, email: null, street: null, apt: null, city: null, state: null, zip: null };

  it('SMS with a phone: the phone read to E.164, the rest none', () => {
    expect(checkFormAnswers(sms)).toEqual({ ok: true, answers: { ...none, contactBy: 'sms', phone: '+15555550101' } });
  });

  it('every field trimmed; a state in lower case; a ZIP+4 with its dash given back as 9 digits', () => {
    expect(
      checkFormAnswers({
        contactBy: 'email',
        phone: ' 555.555.0102 ',
        email: '  test@example.com ',
        street: ' 1 Main St ',
        apt: ' 4B ',
        city: ' Phoenix ',
        state: ' az ',
        zip: ' 85004-1234 ',
      })
    ).toEqual({
      ok: true,
      answers: {
        contactBy: 'email',
        phone: '+15555550102',
        email: 'test@example.com',
        street: '1 Main St',
        apt: '4B',
        city: 'Phoenix',
        state: 'AZ',
        zip: '850041234',
      },
    });
    expect(checkFormAnswers({ ...sms, zip: '850041234' })).toMatchObject({ ok: true, answers: { zip: '850041234' } });
    expect(checkFormAnswers({ ...sms, zip: '85004' })).toMatchObject({ ok: true, answers: { zip: '85004' } });
  });

  it('the address left out - never needed; empty is none', () => {
    expect(checkFormAnswers({ ...sms, street: '', apt: '   ', city: null, state: '', zip: '' })).toEqual({
      ok: true,
      answers: { ...none, contactBy: 'sms', phone: '+15555550101' },
    });
  });

  it('SMS with no phone, Email with no email: each needed', () => {
    expect(checkFormAnswers({ contactBy: 'sms', email: 'test@example.com' })).toEqual({ ok: false, faults: { phone: 'required' } });
    expect(checkFormAnswers({ contactBy: 'email', phone: '5555550101', email: '  ' })).toEqual({ ok: false, faults: { email: 'required' } });
  });

  it('how to hear from us is needed, and only SMS or Email', () => {
    expect(checkFormAnswers({ phone: '5555550101' })).toEqual({ ok: false, faults: { contactBy: 'required' } });
    expect(checkFormAnswers({ contactBy: 'post', phone: '5555550101' })).toEqual({ ok: false, faults: { contactBy: 'invalid' } });
    expect(checkFormAnswers({ contactBy: 'SMS', phone: '5555550101' })).toEqual({ ok: false, faults: { contactBy: 'invalid' } });
  });

  it("each field's fault, all at once", () => {
    expect(
      checkFormAnswers({
        contactBy: 'email',
        phone: '555-0101',
        email: 'not an email',
        street: 's'.repeat(201),
        apt: 7,
        city: 'Phoe\u0000nix',
        state: 'Arizona',
        zip: '8500',
      })
    ).toEqual({
      ok: false,
      faults: { phone: 'invalid', email: 'invalid', street: 'too_long', apt: 'invalid', city: 'invalid', state: 'invalid', zip: 'invalid' },
    });
  });

  it('an email of 201 characters too long; of 200, taken - counted as Postgres counts', () => {
    const at200 = `${'a'.repeat(188)}@example.com`;
    expect(at200).toHaveLength(200);
    expect(checkFormAnswers({ contactBy: 'email', email: at200 })).toMatchObject({ ok: true, answers: { email: at200 } });
    expect(checkFormAnswers({ contactBy: 'email', email: `a${at200}` })).toEqual({ ok: false, faults: { email: 'too_long' } });
    // 200 characters that are 400 UTF-16 units: within the column's 200.
    expect(checkFormAnswers({ ...sms, city: '😀'.repeat(200) })).toMatchObject({ ok: true });
    expect(checkFormAnswers({ ...sms, city: '😀'.repeat(201) })).toEqual({ ok: false, faults: { city: 'too_long' } });
  });

  it('a phone that is not a US number; a ZIP with letters; a territory - none of the fifty or DC', () => {
    expect(checkFormAnswers({ contactBy: 'sms', phone: '+44 20 7946 0958' })).toEqual({ ok: false, faults: { phone: 'invalid' } });
    expect(checkFormAnswers({ ...sms, zip: '85OO4' })).toEqual({ ok: false, faults: { zip: 'invalid' } });
    expect(checkFormAnswers({ ...sms, state: 'PR' })).toEqual({ ok: false, faults: { state: 'invalid' } });
    expect(US_STATES).toHaveLength(51);
    expect(US_STATES).toContain('DC');
  });

  it('a line break in a field is a fault, not a saved answer', () => {
    expect(checkFormAnswers({ ...sms, street: '1 Main St\n2 Other St' })).toEqual({ ok: false, faults: { street: 'invalid' } });
  });

  it('a body that is not an object: nothing answered', () => {
    for (const raw of [null, undefined, 'sms', 7, ['sms']]) {
      expect(checkFormAnswers(raw)).toEqual({ ok: false, faults: { contactBy: 'required' } });
    }
  });

  it('20 answers a link', () => {
    expect(FORM_MAX_SUBMISSIONS).toBe(20);
  });
});

describe('maskEmail (C18)', () => {
  it('the first character, •••, then the @ and the domain', () => {
    expect(maskEmail('maria.k@gmail.com')).toBe('m•••@gmail.com');
  });

  it('a one-letter name', () => {
    expect(maskEmail('a@example.com')).toBe('a•••@example.com');
  });

  it('none for none, and none for what is no email', () => {
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail('   ')).toBeNull();
    expect(maskEmail('no-at-sign')).toBeNull();
    expect(maskEmail('@example.com')).toBeNull();
    expect(maskEmail('name@')).toBeNull();
  });

  it('trimmed first; the last @ splits it', () => {
    expect(maskEmail('  Test@example.com ')).toBe('T•••@example.com');
    expect(maskEmail('"a@b"@example.com')).toBe('"•••@example.com');
  });
});

describe("a rep's details (C24)", () => {
  it("each field as the form's, no way to hear asked - a contactBy sent is not read", () => {
    expect(checkRepDetails({ phone: '555.555.0101', email: 'a@example.com', state: 'ny', zip: '10001', contactBy: 'nonsense' })).toEqual({
      ok: true,
      details: { phone: '+15555550101', email: 'a@example.com', street: null, apt: null, city: null, state: 'NY', zip: '10001' },
    });
  });

  it('none of them needed: an email alone, or an address alone, is a version', () => {
    expect(checkRepDetails({ email: 'a@example.com' }).ok).toBe(true);
    expect(checkRepDetails({ street: '1 Test St', city: 'Testville' }).ok).toBe(true);
  });

  it('every field empty: nothing to keep, phone required', () => {
    expect(checkRepDetails({})).toEqual({ ok: false, faults: { phone: 'required' } });
    expect(checkRepDetails({ phone: '  ', email: '' })).toEqual({ ok: false, faults: { phone: 'required' } });
    expect(checkRepDetails(null)).toEqual({ ok: false, faults: { phone: 'required' } });
  });

  it('a bad field: its fault, as on the form - never "required" beside one', () => {
    expect(checkRepDetails({ phone: '12', zip: '1234', street: 7 })).toEqual({ ok: false, faults: { phone: 'invalid', zip: 'invalid', street: 'invalid' } });
  });
});
