import { money } from '../../shared/money';
import type { PaymentCompleted } from '../../shared/payment-events';
import { NotificationService } from './notification.service';
import type {
  ChannelProvider,
  NewNotification,
  NotificationAttemptRecord,
  NotificationDeliveryStatus,
  NotificationStore,
} from './notification.types';

/** Small in-memory store so the unit test needs no database. */
class InMemoryNotificationStore implements NotificationStore {
  notifications = new Map<
    string,
    {
      data: NewNotification;
      status: NotificationDeliveryStatus;
      attempts: NotificationAttemptRecord[];
    }
  >();

  create(notification: NewNotification): Promise<string> {
    const id = `n-${this.notifications.size + 1}`;
    this.notifications.set(id, {
      data: notification,
      status: 'PENDING',
      attempts: [],
    });
    return Promise.resolve(id);
  }

  recordAttempt(
    notificationId: string,
    attempt: NotificationAttemptRecord,
  ): Promise<void> {
    this.notifications.get(notificationId)?.attempts.push(attempt);
    return Promise.resolve();
  }

  setStatus(
    notificationId: string,
    status: NotificationDeliveryStatus,
  ): Promise<void> {
    const found = this.notifications.get(notificationId);
    if (found) found.status = status;
    return Promise.resolve();
  }
}

const paymentCompleted: PaymentCompleted = {
  type: 'PaymentCompleted',
  payload: {
    paymentId: 'pay-1',
    accountId: 'acc-1',
    amount: money('352.50'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00Z'),
  },
};

describe('NotificationService - hard case #5: SMS provider is down', () => {
  const ONE_MINUTE = 60_000;
  const retryDelaysMs = [ONE_MINUTE, 5 * ONE_MINUTE, 15 * ONE_MINUTE];

  function build() {
    const store = new InMemoryNotificationStore();
    const provider: ChannelProvider = {
      send: jest.fn().mockRejectedValue(new Error('SMS provider unavailable')),
    };
    const sleep = jest.fn().mockResolvedValue(undefined);
    const service = new NotificationService(
      provider,
      store,
      { retryDelaysMs },
      sleep,
    );
    return { store, provider, sleep, service };
  }

  it('does not throw, so the payment is unaffected by the failing SMS', async () => {
    const { service } = build();

    await expect(service.handle(paymentCompleted)).resolves.toBeUndefined();
  });

  it('tries 4 times (1 first try + 3 retries) waiting 1, 5 and 15 minutes', async () => {
    const { service, provider, sleep } = build();

    await service.handle(paymentCompleted);

    expect(provider.send).toHaveBeenCalledTimes(4);
    expect(sleep.mock.calls).toEqual([
      [ONE_MINUTE],
      [5 * ONE_MINUTE],
      [15 * ONE_MINUTE],
    ]);
  });

  it('records every failed attempt and marks the notification UNDELIVERED', async () => {
    const { service, store } = build();

    await service.handle(paymentCompleted);

    const [saved] = [...store.notifications.values()];
    expect(store.notifications.size).toBe(1);
    expect(saved.status).toBe('UNDELIVERED');
    expect(saved.attempts.map((a) => a.attemptNumber)).toEqual([1, 2, 3, 4]);
    expect(saved.attempts.every((a) => !a.success)).toBe(true);
  });
});
