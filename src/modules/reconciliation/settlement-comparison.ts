import type {
  PayLinkPaymentRecord,
  ReconciliationDifferenceRecord,
  SettlementLineInput,
} from './reconciliation.types';

const PAID = 'PAID';

/**
 * Compares the biller's settlement lines with PayLink's payments for the same
 * biller and day. It only reports differences; it never changes a payment or
 * a wallet (US-26: support reviews each difference).
 *
 * Not covered yet: a paid line whose reference PayLink does not know, and paid
 * lines for payments in other states (for example Rejected).
 */
export function compareSettlement(
  lines: SettlementLineInput[],
  payments: PayLinkPaymentRecord[],
): ReconciliationDifferenceRecord[] {
  const paymentsByReference = new Map(payments.map((p) => [p.reference, p]));
  const paidReferences = new Set<string>();
  const differences: ReconciliationDifferenceRecord[] = [];

  for (const line of lines) {
    if (line.status !== PAID) continue;
    const payment = paymentsByReference.get(line.paymentReference);
    if (!payment || paidReferences.has(line.paymentReference)) continue;
    paidReferences.add(line.paymentReference);

    const base = {
      paymentId: payment.id,
      paymentReference: payment.reference,
      paylinkAmount: payment.amount,
      fileAmount: line.amount,
      paylinkState: payment.state,
    };

    if (payment.state === 'FAILED') {
      differences.push({ type: 'FAILED_BUT_PAID_IN_FILE', ...base });
    } else if (payment.state === 'REFUNDED') {
      differences.push({ type: 'REFUNDED_BUT_PAID_IN_FILE', ...base });
    } else if (payment.state === 'UNKNOWN') {
      differences.push({ type: 'UNKNOWN_IN_PAYLINK', ...base });
    } else if (
      payment.state === 'COMPLETED' &&
      !payment.amount.equals(line.amount)
    ) {
      differences.push({ type: 'AMOUNT_MISMATCH', ...base });
    }
  }

  for (const payment of payments) {
    if (payment.state === 'COMPLETED' && !paidReferences.has(payment.reference)) {
      differences.push({
        type: 'MISSING_IN_FILE',
        paymentId: payment.id,
        paymentReference: payment.reference,
        paylinkAmount: payment.amount,
        paylinkState: payment.state,
      });
    }
  }

  return differences;
}
