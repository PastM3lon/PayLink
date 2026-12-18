import type { Money } from '../../shared/money';

/** Same names as the database enum, so the Prisma store can save them as they are. */
export type ReconciliationDifferenceType =
  | 'FAILED_BUT_PAID_IN_FILE'
  | 'REFUNDED_BUT_PAID_IN_FILE'
  | 'MISSING_IN_FILE'
  | 'UNKNOWN_IN_PAYLINK'
  | 'AMOUNT_MISMATCH';

/** One line of the biller's settlement file. */
export interface SettlementLineInput {
  paymentReference: string;
  amount: Money;
  /** "PAID" means the biller received the payment. */
  status: string;
}

/** What PayLink knows about a payment that the biller handled that day. */
export interface PayLinkPaymentRecord {
  id: string;
  reference: string;
  amount: Money;
  /** Payment state, for example COMPLETED, FAILED, UNKNOWN, REFUNDED. */
  state: string;
}

export interface ReconciliationDifferenceRecord {
  type: ReconciliationDifferenceType;
  paymentId: string;
  paymentReference: string;
  paylinkAmount: Money;
  fileAmount?: Money;
  paylinkState: string;
}

/** Reads PayLink's payments for one biller and one day. Read only. */
export interface PaymentSource {
  findForBillerOnDate(
    billerId: string,
    fileDate: Date,
  ): Promise<PayLinkPaymentRecord[]>;
}

export interface ReconciliationReportToSave {
  billerId: string;
  fileDate: Date;
  lines: SettlementLineInput[];
  differences: ReconciliationDifferenceRecord[];
}

/** Where the settlement file, its lines and the differences are saved. */
export interface ReconciliationStore {
  fileExists(billerId: string, fileDate: Date): Promise<boolean>;
  /** Returns the id of the saved settlement file. */
  saveReport(report: ReconciliationReportToSave): Promise<string>;
}

export interface ReconcileInput {
  billerId: string;
  fileDate: Date;
  lines: SettlementLineInput[];
}

export type ReconcileResult =
  | {
      status: 'RECONCILED';
      settlementFileId: string;
      differences: ReconciliationDifferenceRecord[];
    }
  | { status: 'ALREADY_RECONCILED' };
