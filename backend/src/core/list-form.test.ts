import { FORM_LINK_LIFETIME, formLink, isFormCode, newFormCode } from './list-form';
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
