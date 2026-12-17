import { Queue, type Worker } from 'bullmq';
import { money } from '../../../shared/money';
import { PaymentEventPublisher } from '../../../shared/payment-event-publisher';
import type { PaymentCompleted } from '../../../shared/payment-events';
import { InMemoryNotificationStore } from '../../../test-utils/in-memory-notification-store';
import { MockSmsProvider } from '../mock-sms.provider';
import type { NotificationJobData } from './notification-job';
import { NotificationJobProcessor } from './notification-job.processor';
import { NotificationQueueObserver } from './notification-queue.observer';
import { startNotificationWorker } from './notification-worker';
import { redisConnectionFromUrl } from './redis-connection';

/**
 * Needs a running Redis: docker compose up -d redis
 * (compose and CI set TEST_REDIS_URL; the default is the local container).
 */
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379';

// 0.001 minutes = 60 ms, so the test does not wait minutes between attempts.
const config = {
  get: (key: string) =>
    Promise.resolve(
      key === 'notification.retry_delays_minutes'
        ? '[0.001,0.001,0.001]'
        : '3',
    ),
};

const completed: PaymentCompleted = {
  type: 'PaymentCompleted',
  payload: {
    paymentId: 'pay-1',
    accountId: 'acc-1',
    amount: money('352.50'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00.000Z'),
  },
};

async function waitFor(condition: () => boolean, timeoutMs = 8000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Condition not met in time');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe('Notifications through the Redis broker (hard case #5)', () => {
  jest.setTimeout(20_000);

  const connection = redisConnectionFromUrl(REDIS_URL);
  let queueName: string;
  let queue: Queue<NotificationJobData>;
  let worker: Worker<NotificationJobData> | undefined;
  let sms: MockSmsProvider;
  let store: InMemoryNotificationStore;
  let publisher: PaymentEventPublisher;

  const startWorker = () => {
    worker = startNotificationWorker({
      connection,
      queueName,
      processor: new NotificationJobProcessor(sms, store),
    });
  };

  beforeEach(() => {
    // A new queue name per test keeps the tests apart from each other.
    queueName = `test-notifications-${Date.now()}-${Math.random()}`;
    queue = new Queue<NotificationJobData>(queueName, { connection });
    sms = new MockSmsProvider();
    store = new InMemoryNotificationStore();
    publisher = new PaymentEventPublisher();
    publisher.subscribe(new NotificationQueueObserver(queue, config));
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
    await queue.obliterate({ force: true });
    await queue.close();
  });

  it('SMS provider down: 4 attempts through the queue, then UNDELIVERED', async () => {
    sms.setDown(true);
    startWorker();

    publisher.publish(completed);
    await waitFor(
      () => [...store.notifications.values()][0]?.status === 'UNDELIVERED',
    );

    const [saved] = [...store.notifications.values()];
    expect(saved.attempts.map((a) => a.attemptNumber)).toEqual([1, 2, 3, 4]);
    expect(saved.attempts.every((a) => !a.success)).toBe(true);
    expect(store.notifications.size).toBe(1);
  });

  it('an event published while the worker is down is delivered when it starts', async () => {
    publisher.publish(completed);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(store.notifications.size).toBe(0); // nobody is consuming yet

    startWorker();
    await waitFor(
      () => [...store.notifications.values()][0]?.status === 'DELIVERED',
    );

    expect(sms.sent).toHaveLength(1);
  });

  it('the same event published twice produces one notification', async () => {
    startWorker();

    publisher.publish(completed);
    publisher.publish(completed);
    await waitFor(
      () => [...store.notifications.values()][0]?.status === 'DELIVERED',
    );
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(store.notifications.size).toBe(1);
    expect(sms.sent).toHaveLength(1);
  });
});
