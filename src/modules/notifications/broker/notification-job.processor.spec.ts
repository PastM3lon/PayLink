import { InMemoryNotificationStore } from '../../../test-utils/in-memory-notification-store';
import { MockSmsProvider } from '../mock-sms.provider';
import { serializePaymentEvent, type NotificationJobData } from './notification-job';
import {
  NotificationJobProcessor,
  type NotificationJob,
} from './notification-job.processor';
import { money } from '../../../shared/money';

const data: NotificationJobData = {
  event: serializePaymentEvent({
    type: 'PaymentCompleted',
    payload: {
      paymentId: 'pay-1',
      accountId: 'acc-1',
      amount: money('352.50'),
      currency: 'EGP',
      occurredAt: new Date('2026-12-14T10:00:00.000Z'),
    },
  }),
  retryDelaysMs: [60_000, 300_000, 900_000], // 4 attempts in total
};

/** A fake BullMQ job whose data is kept like the real one keeps it. */
function fakeJob(attemptsMade: number, current = data): NotificationJob {
  const job: NotificationJob = {
    attemptsMade,
    data: current,
    updateData: (next) => {
      job.data = next;
      return Promise.resolve();
    },
  };
  return job;
}

describe('NotificationJobProcessor (one attempt per call)', () => {
  function build(smsDown: boolean) {
    const sms = new MockSmsProvider();
    sms.setDown(smsDown);
    const store = new InMemoryNotificationStore();
    return { sms, store, processor: new NotificationJobProcessor(sms, store) };
  }

  it('a failed attempt is recorded and thrown, so the broker retries it', async () => {
    const { store, processor } = build(true);

    await expect(processor.process(fakeJob(0))).rejects.toThrow(
      'SMS provider unavailable',
    );

    const [saved] = [...store.notifications.values()];
    expect(saved.status).toBe('PENDING');
    expect(saved.attempts).toEqual([
      {
        attemptNumber: 1,
        success: false,
        error: 'SMS provider unavailable',
      },
    ]);
  });

  it('keeps the same notification row across the retries', async () => {
    const { store, processor } = build(true);
    const job = fakeJob(0);

    await expect(processor.process(job)).rejects.toThrow();
    job.attemptsMade = 1;
    await expect(processor.process(job)).rejects.toThrow();

    expect(store.notifications.size).toBe(1);
    const [saved] = [...store.notifications.values()];
    expect(saved.attempts.map((a) => a.attemptNumber)).toEqual([1, 2]);
  });

  it('after the last attempt it marks UNDELIVERED and does not throw', async () => {
    const { store, processor } = build(true);
    const job = fakeJob(3); // the 4th and last attempt

    await expect(processor.process(job)).resolves.toBeUndefined();

    const [saved] = [...store.notifications.values()];
    expect(saved.status).toBe('UNDELIVERED');
    expect(saved.attempts[0].attemptNumber).toBe(4);
  });

  it('marks DELIVERED when the provider works, even on a later attempt', async () => {
    const { sms, store, processor } = build(false);

    await processor.process(fakeJob(2));

    const [saved] = [...store.notifications.values()];
    expect(saved.status).toBe('DELIVERED');
    expect(saved.attempts).toEqual([{ attemptNumber: 3, success: true }]);
    expect(sms.sent).toHaveLength(1);
  });
});
