import { money } from '../../shared/money';
import type {
  PayLinkPaymentRecord,
  SettlementLineInput,
} from './reconciliation.types';
import {
  compareSettlement,
  planUnknownResolutions,
} from './settlement-comparison';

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
    expect(differences[0].paylinkAmount?.toFixed(2)).toBe('350.00');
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

  it('does not flag an Unknown payment the file lists as paid with the same amount (it is settled instead)', () => {
    const differences = compareSettlement(
      [paid('REF-4', '60.00')],
      [payment('REF-4', '60.00', 'UNKNOWN')],
    );

    expect(differences).toEqual([]);
  });

  it('AC-12: flags an Unknown payment the file lists with a different amount', () => {
    const differences = compareSettlement(
      [paid('REF-4', '300.00')],
      [payment('REF-4', '350.00', 'UNKNOWN')],
    );

    expect(differences.map((d) => d.type)).toEqual(['AMOUNT_MISMATCH']);
  });

  it('AC-5: flags a paid reference PayLink has no payment for, without a payment id', () => {
    const differences = compareSettlement(
      [paid('REF-X', '75.00')],
      [payment('REF-1', '10.00', 'COMPLETED')],
    );

    expect(differences).toHaveLength(2);
    expect(differences[0]).toMatchObject({
      type: 'UNKNOWN_REFERENCE_IN_FILE',
      paymentReference: 'REF-X',
    });
    expect(differences[0].paymentId).toBeUndefined();
    expect(differences[0].paylinkAmount).toBeUndefined();
    expect(differences[0].fileAmount?.toFixed(2)).toBe('75.00');
  });

  it('AC-5: ignores an unknown reference the file does not mark as paid', () => {
    const differences = compareSettlement(
      [{ ...paid('REF-X', '75.00'), status: 'FAILED' }],
      [],
    );

    expect(differences).toEqual([]);
  });

  it('reports a duplicated unknown reference once', () => {
    const differences = compareSettlement(
      [paid('REF-X', '75.00'), paid('REF-X', '75.00')],
      [],
    );

    expect(differences).toHaveLength(1);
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
    expect(differences[0].paylinkAmount?.toFixed(2)).toBe('352.50');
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

describe('planUnknownResolutions (US-26 AC-3, AC-4, AC-12)', () => {
  const unknown = (
    reference: string,
    amount: string,
    statusQueriesExhausted: boolean,
  ): PayLinkPaymentRecord => ({
    ...payment(reference, amount, 'UNKNOWN'),
    statusQueriesExhausted,
  });

  it('AC-3: completes an Unknown payment the file lists as paid with the same amount', () => {
    const plan = planUnknownResolutions(
      [paid('REF-1', '352.50')],
      [unknown('REF-1', '352.50', true)],
    );

    expect(plan.complete.map((p) => p.reference)).toEqual(['REF-1']);
    expect(plan.refund).toEqual([]);
  });

  it('AC-3: completes even if the status queries are not all done (the biller confirmed)', () => {
    const plan = planUnknownResolutions(
      [paid('REF-1', '352.50')],
      [unknown('REF-1', '352.50', false)],
    );

    expect(plan.complete).toHaveLength(1);
  });

  it('AC-4: refunds an Unknown payment the file does not list, once all queries are done', () => {
    const plan = planUnknownResolutions([], [unknown('REF-2', '352.50', true)]);

    expect(plan.refund.map((p) => p.reference)).toEqual(['REF-2']);
    expect(plan.complete).toEqual([]);
  });

  it('AC-4: treats a line that is not PAID as not received', () => {
    const plan = planUnknownResolutions(
      [{ ...paid('REF-2', '352.50'), status: 'FAILED' }],
      [unknown('REF-2', '352.50', true)],
    );

    expect(plan.refund).toHaveLength(1);
  });

  it('never refunds while status queries are still pending', () => {
    const plan = planUnknownResolutions([], [unknown('REF-2', '352.50', false)]);

    expect(plan).toEqual({ complete: [], refund: [] });
  });

  it('AC-12: leaves an Unknown payment alone when the file amount differs', () => {
    const plan = planUnknownResolutions(
      [paid('REF-3', '300.00')],
      [unknown('REF-3', '350.00', true)],
    );

    expect(plan).toEqual({ complete: [], refund: [] });
  });

  it('ignores payments that are not Unknown', () => {
    const plan = planUnknownResolutions(
      [],
      [{ ...payment('REF-4', '10.00', 'COMPLETED'), statusQueriesExhausted: true }],
    );

    expect(plan).toEqual({ complete: [], refund: [] });
  });
});
