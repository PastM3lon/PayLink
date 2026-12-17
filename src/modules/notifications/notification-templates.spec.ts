import { money } from '../../shared/money';
import type { PaymentEvent } from '../../shared/payment-events';
import { renderPaymentNotification } from './notification-templates';

const payload = {
  paymentId: 'pay-1',
  accountId: 'acc-1',
  amount: money('352.5'),
  currency: 'EGP' as const,
  occurredAt: new Date('2026-12-14T10:00:00Z'),
};

describe('renderPaymentNotification', () => {
  it('tells the customer a completed payment succeeded, with 2 decimals', () => {
    const event: PaymentEvent = { type: 'PaymentCompleted', payload };

    expect(renderPaymentNotification(event)).toEqual({
      templateId: 'payment-completed-sms',
      body: 'Your payment of 352.50 EGP was completed.',
    });
  });

  it('tells the customer a failed payment returned their money', () => {
    const event: PaymentEvent = {
      type: 'PaymentFailed',
      payload: { ...payload, reasonCode: 'BILLER_REFUSED' },
    };

    const rendered = renderPaymentNotification(event);

    expect(rendered.templateId).toBe('payment-failed-sms');
    expect(rendered.body).toContain('failed');
    expect(rendered.body).toContain('money was returned');
  });

  it('tells the customer a rejected payment was rejected', () => {
    const event: PaymentEvent = {
      type: 'PaymentRejected',
      payload: { ...payload, reasonCode: 'DAILY_LIMIT_EXCEEDED' },
    };

    expect(renderPaymentNotification(event).templateId).toBe(
      'payment-rejected-sms',
    );
  });
});
