import { compareSettlement } from './settlement-comparison';
import type {
  PaymentSource,
  ReconcileInput,
  ReconcileResult,
  ReconciliationStore,
} from './reconciliation.types';

/**
 * Reconciles one biller's settlement file for one day: reads PayLink's
 * payments, compares them with the file and saves the file and the
 * differences. Payments are only read, never changed.
 */
export class ReconciliationService {
  constructor(
    private readonly payments: PaymentSource,
    private readonly store: ReconciliationStore,
  ) {}

  async reconcile(input: ReconcileInput): Promise<ReconcileResult> {
    const { billerId, fileDate, lines } = input;

    if (await this.store.fileExists(billerId, fileDate)) {
      return { status: 'ALREADY_RECONCILED' };
    }

    const payments = await this.payments.findForBillerOnDate(
      billerId,
      fileDate,
    );
    const differences = compareSettlement(lines, payments);
    const settlementFileId = await this.store.saveReport({
      billerId,
      fileDate,
      lines,
      differences,
    });

    return { status: 'RECONCILED', settlementFileId, differences };
  }
}
