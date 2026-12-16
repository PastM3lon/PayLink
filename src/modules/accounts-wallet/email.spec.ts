import { normalizeEmail } from './email';

describe('normalizeEmail', () => {
  it('trims surrounding whitespace and lowercases the address', () => {
    expect(normalizeEmail(' A@x.com ')).toBe('a@x.com');
    expect(normalizeEmail('a@x.com')).toBe('a@x.com');
  });
});
