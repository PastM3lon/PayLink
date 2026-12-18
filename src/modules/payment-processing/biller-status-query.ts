export const BILLER_STATUS_QUERY = 'BILLER_STATUS_QUERY';

export type BillerStatusQueryStatus =
  | 'COMPLETED'
  | 'FAILED'
  | 'PENDING'
  | 'UNKNOWN';

export interface BillerStatusQueryInput {
  paymentReference: string;
  billerServiceId: string;
}

export interface BillerStatusQueryResult {
  status: BillerStatusQueryStatus;
  billerReference?: string;
  reason?: string;
}

/** Port used by the Unknown retry worker; implemented by biller integration. */
export interface BillerStatusQuery {
  queryStatus(
    input: BillerStatusQueryInput,
  ): Promise<BillerStatusQueryResult>;
}
