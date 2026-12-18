import type {
  PayLinkPaymentRecord,
  ReconciliationDifferenceRecord,
  SettlementLineInput,
} from './reconciliation.types';

const PAID = 'PAID';
const UNKNOWN = 'UNKNOWN';

/**
 * Compares the biller's settlement lines with PayLink's payments for the same
 * biller and day. It only reports differences; it never changes a payment or
 * a wallet (US-26: support reviews each difference).
 *
 * An Unknown payment that the file lists as paid with the same amount is not a
 * difference: it is settled by {@link planUnknownResolutions} (AC-3). With a
 * different amount it is a difference and stays Unknown (AC-12).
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
    if (paidReferences.has(line.paymentReference)) continue;
    paidReferences.add(line.paymentReference);

    const payment = paymentsByReference.get(line.paymentReference);
    if (!payment) {
      // AC-5: flag it for support; no payment is created.
      differences.push({
        type: 'UNKNOWN_REFERENCE_IN_FILE',
        paymentReference: line.paymentReference,
        fileAmount: line.amount,
      });
      continue;
    }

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
    } else if (
      (payment.state === 'COMPLETED' || payment.state === UNKNOWN) &&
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

export interface UnknownResolutionPlan {
  /** Unknown payments the file lists as paid with the same amount (AC-3). */
  complete: PayLinkPaymentRecord[];
  /** Unknown payments the biller never received, safe to refund (AC-4). */
  refund: PayLinkPaymentRecord[];
}

/**
 * Decides which Unknown payments the settlement file settles. Pure: it changes
 * nothing.
 *
 * - Listed as paid, same amount: the biller has the money, so complete it.
 * - Listed as paid, different amount: leave it Unknown (AC-12, a difference).
 * - Not listed as paid: refund it, but only once every status query is done.
 *   An Unknown payment is never refunded while PayLink could still learn the
 *   answer from the biller.
 */
export function planUnknownResolutions(
  lines: SettlementLineInput[],
  payments: PayLinkPaymentRecord[],
): UnknownResolutionPlan {
  const paidLines = new Map<string, SettlementLineInput>();
  for (const line of lines) {
    if (line.status === PAID && !paidLines.has(line.paymentReference)) {
      paidLines.set(line.paymentReference, line);
    }
  }

  const plan: UnknownResolutionPlan = { complete: [], refund: [] };
  for (const payment of payments) {
    if (payment.state !== UNKNOWN) continue;
    const line = paidLines.get(payment.reference);
    if (line) {
      if (payment.amount.equals(line.amount)) plan.complete.push(payment);
    } else if (payment.statusQueriesExhausted === true) {
      plan.refund.push(payment);
    }
  }
  return plan;
}
