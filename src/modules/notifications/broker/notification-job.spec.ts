import { money } from '../../../shared/money';
import type { PaymentEvent } from '../../../shared/payment-events';
import {
  deserializePaymentEvent,
  notificationJobId,
  serializePaymentEvent,
} from './notification-job';

const failed: PaymentEvent = {
  type: 'PaymentFailed',
  payload: {
    paymentId: 'pay-7',
    accountId: 'acc-1',
    amount: money('350.5'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00.000Z'),
    reasonCode: 'BILLER_REFUSED',
  },
};

describe('notification job serialization', () => {
  it('survives a JSON round trip through Redis with exact money and date', () => {
    const throughRedis = JSON.parse(
      JSON.stringify(serializePaymentEvent(failed)),
    ) as ReturnType<typeof serializePaymentEvent>;

    const restored = deserializePaymentEvent(throughRedis);

    expect(restored.type).toBe('PaymentFailed');
    expect(restored.payload.amount.toFixed(2)).toBe('350.50');
    expect(restored.payload.occurredAt).toEqual(failed.payload.occurredAt);
    expect(restored.payload.reasonCode).toBe('BILLER_REFUSED');
    expect(restored.payload.paymentId).toBe('pay-7');
  });

  it('writes the amount as a string, never as a floating point number', () => {
    expect(serializePaymentEvent(failed).payload.amount).toBe('350.50');
  });

  it('gives the same job id to the same event of the same payment', () => {
    expect(notificationJobId(failed)).toBe('PaymentFailed-pay-7');
    expect(notificationJobId(failed)).toBe(notificationJobId({ ...failed }));
  });

  it('gives different job ids to different event types of one payment', () => {
    const completed: PaymentEvent = { ...failed, type: 'PaymentCompleted' };

    expect(notificationJobId(completed)).not.toBe(notificationJobId(failed));
  });
});
