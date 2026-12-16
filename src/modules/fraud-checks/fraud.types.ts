import type { Money } from '../../shared/money';

export interface FraudAssessmentInput {
  accountId: string;
  paymentId: string;
  amount: Money;
}

export type FraudDecision = 'APPROVE' | 'REJECT' | 'REVIEW';

export interface FraudAssessmentResult {
  decision: FraudDecision;
  reasonCodes: readonly string[];
}
