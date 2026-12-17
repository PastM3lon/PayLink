import { money } from '../../../shared/money';
import type { PaymentEvent } from '../../../shared/payment-events';

export const NOTIFICATION_QUEUE_NAME = 'paylink-notifications';
export const NOTIFICATION_JOB_NAME = 'deliver';
/** Name of the custom backoff: the delay comes from the job's own data. */
export const NOTIFICATION_BACKOFF_TYPE = 'paylink-delays';

/** A payment event in a form that can travel through Redis as JSON. */
export interface SerializedPaymentEvent {
  type: PaymentEvent['type'];
  payload: {
    paymentId: string;
    accountId: string;
    amount: string;
    currency: string;
    occurredAt: string;
    reasonCode?: string;
    reason?: string;
  };
}

export interface NotificationJobData {
  event: SerializedPaymentEvent;
  /** Waits between attempts, read from configuration when the job is added. */
  retryDelaysMs: number[];
  /** Set after the first attempt so that every retry updates the same row. */
  notificationId?: string;
}

export function serializePaymentEvent(
  event: PaymentEvent,
): SerializedPaymentEvent {
  const { amount, occurredAt, ...rest } = event.payload;
  return {
    type: event.type,
    payload: {
      ...rest,
      amount: amount.toFixed(2),
      occurredAt: occurredAt.toISOString(),
    },
  };
}

export function deserializePaymentEvent(
  serialized: SerializedPaymentEvent,
): PaymentEvent {
  const { amount, occurredAt, ...rest } = serialized.payload;
  return {
    type: serialized.type,
    payload: {
      ...rest,
      amount: money(amount),
      occurredAt: new Date(occurredAt),
    },
  };
}

/**
 * One job per (event type, payment). Adding the same job twice, for example
 * when a callback arrives twice, returns the existing job: one notification.
 */
export function notificationJobId(event: PaymentEvent): string {
  return `${event.type}-${event.payload.paymentId}`;
}
