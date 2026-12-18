import type { Money } from '../../shared/money';

/** Same names as the database enum, so the Prisma store can save them as they are. */
export type ReconciliationDifferenceType =
  | 'FAILED_BUT_PAID_IN_FILE'
  | 'REFUNDED_BUT_PAID_IN_FILE'
  | 'MISSING_IN_FILE'
  /** An Unknown payment that reconciliation could not settle by itself. */
  | 'UNKNOWN_IN_PAYLINK'
  | 'AMOUNT_MISMATCH'
  /** US-26 AC-5: the file lists a paid reference PayLink has no payment for. */
  | 'UNKNOWN_REFERENCE_IN_FILE';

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
  /**
   * Only read for UNKNOWN payments: true when PayLink has nothing left to ask
   * the biller (all 3 status queries are done, or the biller has no status
   * query). Only then may a payment missing from the file be refunded.
   */
  statusQueriesExhausted?: boolean;
}

export interface ReconciliationDifferenceRecord {
  type: ReconciliationDifferenceType;
  /** Missing when PayLink has no payment for the reference (AC-5). */
  paymentId?: string;
  paymentReference: string;
  /** Missing when PayLink has no payment for the reference (AC-5). */
  paylinkAmount?: Money;
  fileAmount?: Money;
  paylinkState?: string;
}

/** Reads PayLink's payments for one biller and one day. Read only. */
export interface PaymentSource {
  findForBillerOnDate(
    billerId: string,
    fileDate: Date,
  ): Promise<PayLinkPaymentRecord[]>;
}

/** What happened when reconciliation tried to settle one Unknown payment. */
export type UnknownResolutionOutcome =
  /** The payment was completed or refunded. */
  | 'APPLIED'
  /** It was no longer Unknown (a retry or callback got there first). */
  | 'NOT_APPLICABLE'
  /** Something went wrong; the payment is still Unknown. */
  | 'ERROR';

/**
 * Settles an Unknown payment (US-26 AC-3 and AC-4). The Reconciliation module
 * never touches wallets itself: this port is bound to Payment Processing.
 */
export interface UnknownPaymentResolver {
  /** The biller confirmed: Unknown becomes Completed. */
  complete(reference: string, now: Date): Promise<UnknownResolutionOutcome>;
  /** The biller did not receive it: Unknown becomes Failed, then Refunded. */
  refund(
    reference: string,
    reason: string,
    now: Date,
  ): Promise<UnknownResolutionOutcome>;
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
  /** The day the biller processed the payments, as a UTC-midnight date. */
  fileDate: Date;
  lines: SettlementLineInput[];
  /** Time used for the payment transitions. Defaults to the current time. */
  now?: Date;
}

export interface ReconcileResolutions {
  /** References of Unknown payments that became Completed (AC-3). */
  completed: string[];
  /** References of Unknown payments that became Failed, then Refunded (AC-4). */
  refunded: string[];
}

export type ReconcileResult =
  | {
      status: 'RECONCILED';
      settlementFileId: string;
      differences: ReconciliationDifferenceRecord[];
      resolutions: ReconcileResolutions;
    }
  | { status: 'ALREADY_RECONCILED' };
