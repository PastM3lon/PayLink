import { money } from '../../shared/money';
import type {
  PayLinkPaymentRecord,
  SettlementLineInput,
} from './reconciliation.types';
import { compareSettlement } from './settlement-comparison';

const paid = (reference: string, amount: string): SettlementLineInput => ({
  paymentReference: reference,
  amount: money(amount),
  status: 'PAID',
});

const payment = (
  reference: string,
  amount: string,
  state: string,
): PayLinkPaymentRecord => ({
  id: `id-${reference}`,
  reference,
  amount: money(amount),
  state,
});

describe('compareSettlement (US-26)', () => {
  it('reports nothing when every payment matches the settlement file', () => {
    const differences = compareSettlement(
      [paid('REF-1', '350.00'), paid('REF-2', '120.00')],
      [
        payment('REF-1', '350.00', 'COMPLETED'),
        payment('REF-2', '120.00', 'COMPLETED'),
      ],
    );

    expect(differences).toEqual([]);
  });

  it('hard case #7: flags a payment PayLink has as Failed but the file lists as paid', () => {
    const differences = compareSettlement(
      [paid('REF-7', '350.00')],
      [payment('REF-7', '350.00', 'FAILED')],
    );

    expect(differences).toHaveLength(1);
    expect(differences[0]).toMatchObject({
      type: 'FAILED_BUT_PAID_IN_FILE',
      paymentId: 'id-REF-7',
      paymentReference: 'REF-7',
      paylinkState: 'FAILED',
    });
    expect(differences[0].paylinkAmount.toFixed(2)).toBe('350.00');
    expect(differences[0].fileAmount?.toFixed(2)).toBe('350.00');
  });

  it('flags a refunded payment that the file lists as paid', () => {
    const differences = compareSettlement(
      [paid('REF-3', '80.00')],
      [payment('REF-3', '80.00', 'REFUNDED')],
    );

    expect(differences.map((d) => d.type)).toEqual([
      'REFUNDED_BUT_PAID_IN_FILE',
    ]);
  });

  it('flags a payment PayLink still has as Unknown but the file lists as paid', () => {
    const differences = compareSettlement(
      [paid('REF-4', '60.00')],
      [payment('REF-4', '60.00', 'UNKNOWN')],
    );

    expect(differences.map((d) => d.type)).toEqual(['UNKNOWN_IN_PAYLINK']);
  });

  it('flags a completed payment that is missing from the file', () => {
    const differences = compareSettlement(
      [],
      [payment('REF-5', '200.00', 'COMPLETED')],
    );

    expect(differences).toHaveLength(1);
    expect(differences[0]).toMatchObject({
      type: 'MISSING_IN_FILE',
      paymentReference: 'REF-5',
      paylinkState: 'COMPLETED',
    });
    expect(differences[0].fileAmount).toBeUndefined();
  });

  it('counts a line the biller did not mark as paid as not received', () => {
    const differences = compareSettlement(
      [{ ...paid('REF-6', '90.00'), status: 'REJECTED' }],
      [payment('REF-6', '90.00', 'COMPLETED')],
    );

    expect(differences.map((d) => d.type)).toEqual(['MISSING_IN_FILE']);
  });

  it('flags a different amount on a completed payment, comparing exact decimals', () => {
    const differences = compareSettlement(
      [paid('REF-8', '350.00')],
      [payment('REF-8', '352.50', 'COMPLETED')],
    );

    expect(differences).toHaveLength(1);
    expect(differences[0].type).toBe('AMOUNT_MISMATCH');
    expect(differences[0].paylinkAmount.toFixed(2)).toBe('352.50');
    expect(differences[0].fileAmount?.toFixed(2)).toBe('350.00');
  });

  it('treats 350 and 350.00 as the same amount', () => {
    const differences = compareSettlement(
      [paid('REF-9', '350')],
      [payment('REF-9', '350.00', 'COMPLETED')],
    );

    expect(differences).toEqual([]);
  });
});
