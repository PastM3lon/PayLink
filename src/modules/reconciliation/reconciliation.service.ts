import { compareSettlement, planUnknownResolutions } from './settlement-comparison';
import type {
  PaymentSource,
  ReconcileInput,
  ReconcileResult,
  ReconciliationDifferenceRecord,
  ReconciliationStore,
  UnknownPaymentResolver,
} from './reconciliation.types';

const REFUND_REASON = 'Biller did not list the payment in its settlement file';

/**
 * Reconciles one biller's settlement file for one day: reads PayLink's
 * payments, compares them with the file, settles the Unknown payments the file
 * answers (US-26 AC-3, AC-4) and saves the file and the differences.
 *
 * Only Unknown payments are ever changed, and only through the resolver, so
 * Payment Processing keeps control of the life cycle and the wallet.
 */
export class ReconciliationService {
  constructor(
    private readonly payments: PaymentSource,
    private readonly store: ReconciliationStore,
    private readonly resolver: UnknownPaymentResolver,
  ) {}

  async reconcile(input: ReconcileInput): Promise<ReconcileResult> {
    const { billerId, fileDate, lines } = input;
    const now = input.now ?? new Date();

    if (await this.store.fileExists(billerId, fileDate)) {
      return { status: 'ALREADY_RECONCILED' };
    }

    const payments = await this.payments.findForBillerOnDate(
      billerId,
      fileDate,
    );
    const differences = compareSettlement(lines, payments);
    const plan = planUnknownResolutions(lines, payments);

    // Settle first, save after: if saving fails the file can be uploaded
    // again, and the payments that were already settled are no longer Unknown.
    const resolutions = { completed: [] as string[], refunded: [] as string[] };

    for (const payment of plan.complete) {
      const outcome = await this.resolver.complete(payment.reference, now);
      if (outcome === 'APPLIED') {
        resolutions.completed.push(payment.reference);
      } else if (outcome === 'ERROR') {
        differences.push(stillUnknown(payment));
      }
    }

    for (const payment of plan.refund) {
      const outcome = await this.resolver.refund(
        payment.reference,
        REFUND_REASON,
        now,
      );
      if (outcome === 'APPLIED') {
        resolutions.refunded.push(payment.reference);
      } else if (outcome === 'ERROR') {
        differences.push(stillUnknown(payment));
      }
    }

    // An Unknown payment that is neither settled nor already flagged (its
    // status queries are still running) is shown to support, because this file
    // will not be looked at again.
    const settled = new Set([...plan.complete, ...plan.refund].map((p) => p.reference));
    const flagged = new Set(differences.map((d) => d.paymentReference));
    for (const payment of payments) {
      if (
        payment.state === 'UNKNOWN' &&
        !settled.has(payment.reference) &&
        !flagged.has(payment.reference)
      ) {
        differences.push(stillUnknown(payment));
      }
    }

    const settlementFileId = await this.store.saveReport({
      billerId,
      fileDate,
      lines,
      differences,
    });

    return { status: 'RECONCILED', settlementFileId, differences, resolutions };
  }
}

function stillUnknown(payment: {
  id: string;
  reference: string;
  amount: ReconciliationDifferenceRecord['paylinkAmount'];
  state: string;
}): ReconciliationDifferenceRecord {
  return {
    type: 'UNKNOWN_IN_PAYLINK',
    paymentId: payment.id,
    paymentReference: payment.reference,
    paylinkAmount: payment.amount,
    paylinkState: payment.state,
  };
}
