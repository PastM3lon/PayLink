import type Decimal from 'decimal.js';

export interface FraudContext {
  payerAccountId: string;
  billAmount: Decimal;
  now: Date;
}

export interface FraudResult {
  passed: boolean;
  reason?: string;
  remainingAllowance?: Decimal;
  blockAccount: boolean;
}
