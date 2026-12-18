import { DomainError } from '../../shared/domain-error';
import { parseSettlementCsv } from './settlement-file.parser';

describe('parseSettlementCsv', () => {
  it('reads lines with exact decimal amounts and upper-cased status', () => {
    const lines = parseSettlementCsv(
      'payment_reference,amount,status\r\nREF-1,350.00,paid\nREF-2,80,FAILED\n\n',
    );

    expect(lines).toHaveLength(2);
    expect(lines[0].paymentReference).toBe('REF-1');
    expect(lines[0].amount.toFixed(2)).toBe('350.00');
    expect(lines[0].status).toBe('PAID');
    expect(lines[1].amount.toFixed(2)).toBe('80.00');
    expect(lines[1].status).toBe('FAILED');
  });

  it('accepts a header-only file as a valid empty day', () => {
    expect(parseSettlementCsv('payment_reference,amount,status\n')).toEqual([]);
  });

  it('accepts a BOM, header spacing and quoted references', () => {
    const lines = parseSettlementCsv(
      '\uFEFFPayment Reference,Amount,Status\n"REF,1",10.5,PAID',
    );

    expect(lines[0].paymentReference).toBe('REF,1');
    expect(lines[0].amount.toFixed(2)).toBe('10.50');
  });

  it.each([
    ['an empty file', ''],
    ['a blank file', '  \n\n'],
    ['a missing header', 'REF-1,350.00,PAID'],
    ['a wrong column count', 'payment_reference,amount,status\nREF-1,350.00'],
    ['a text amount', 'payment_reference,amount,status\nREF-1,abc,PAID'],
    ['a negative amount', 'payment_reference,amount,status\nREF-1,-5,PAID'],
    ['3 decimal places', 'payment_reference,amount,status\nREF-1,1.234,PAID'],
    ['a missing status', 'payment_reference,amount,status\nREF-1,5.00,'],
  ])('refuses %s with INVALID_SETTLEMENT_FILE', (_name, content) => {
    expect(() => parseSettlementCsv(content)).toThrow(DomainError);
    try {
      parseSettlementCsv(content);
    } catch (error) {
      expect((error as DomainError).code).toBe('INVALID_SETTLEMENT_FILE');
    }
  });
});
