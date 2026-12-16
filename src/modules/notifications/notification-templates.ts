import type { PaymentEvent } from '../../shared/payment-events';

export interface RenderedNotification {
  templateId: string;
  body: string;
}

/** Turns a payment event into the SMS text and the id of the template used. */
export function renderPaymentNotification(
  event: PaymentEvent,
): RenderedNotification {
  const amount = `${event.payload.amount.toFixed(2)} ${event.payload.currency}`;
  switch (event.type) {
    case 'PaymentCompleted':
      return {
        templateId: 'payment-completed-sms',
        body: `Your payment of ${amount} was completed.`,
      };
    case 'PaymentFailed':
      return {
        templateId: 'payment-failed-sms',
        body: `Your payment of ${amount} failed. Your money was returned.`,
      };
    case 'PaymentRejected':
      return {
        templateId: 'payment-rejected-sms',
        body: `Your payment of ${amount} was rejected.`,
      };
  }
}
