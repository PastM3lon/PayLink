import { money } from '../../../shared/money';
import type { PaymentCompleted } from '../../../shared/payment-events';
import type { NotificationJobData } from './notification-job';
import { NotificationQueueObserver } from './notification-queue.observer';

const event: PaymentCompleted = {
  type: 'PaymentCompleted',
  payload: {
    paymentId: 'pay-1',
    accountId: 'acc-1',
    amount: money('352.50'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00.000Z'),
  },
};

const config = {
  get: (key: string) =>
    Promise.resolve(
      key === 'notification.retry_delays_minutes' ? '[1,5,15]' : '3',
    ),
};

describe('NotificationQueueObserver', () => {
  it('puts the event in the queue with the retry rules and does not send', async () => {
    const add = jest.fn().mockResolvedValue({});
    const observer = new NotificationQueueObserver({ add }, config);

    await observer.handle(event);

    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, options] = add.mock.calls[0] as [
      string,
      NotificationJobData,
      Record<string, unknown>,
    ];
    expect(name).toBe('deliver');
    expect(data.retryDelaysMs).toEqual([60_000, 300_000, 900_000]);
    expect(data.event.payload.amount).toBe('352.50');
    expect(options).toMatchObject({
      jobId: 'PaymentCompleted-pay-1',
      attempts: 4,
      backoff: { type: 'paylink-delays' },
    });
  });

  it('uses fewer attempts when configuration allows fewer retries', async () => {
    const add = jest.fn().mockResolvedValue({});
    const observer = new NotificationQueueObserver(
      { add },
      {
        get: (key: string) =>
          Promise.resolve(
            key === 'notification.retry_delays_minutes' ? '[1,5,15]' : '1',
          ),
      },
    );

    await observer.handle(event);

    expect(add.mock.calls[0][2]).toMatchObject({ attempts: 2 });
  });
});
