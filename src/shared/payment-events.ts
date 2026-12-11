import type { Money } from './money';

export interface PaymentEventPayload {
  paymentId: string;
  accountId: string;
  amount: Money;
  currency: string;
  occurredAt: Date;
  reasonCode?: string;
  reason?: string;
}

export interface PaymentCompleted {
  type: 'PaymentCompleted';
  payload: PaymentEventPayload;
}

export interface PaymentFailed {
  type: 'PaymentFailed';
  payload: PaymentEventPayload;
}

export interface PaymentRejected {
  type: 'PaymentRejected';
  payload: PaymentEventPayload;
}

export type PaymentEvent =
  | PaymentCompleted
  | PaymentFailed
  | PaymentRejected;
