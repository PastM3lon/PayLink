import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { money } from '../../shared/money';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import type { PaymentCompleted } from '../../shared/payment-events';
import { PaymentEventsModule } from '../../shared/payment-events.module';
import { ConfigurationService } from '../configuration';
import { MockSmsProvider } from './mock-sms.provider';
import { NOTIFICATION_SLEEP, SMS_PROVIDER } from './notification.tokens';
import type {
  NewNotification,
  NotificationAttemptRecord,
  NotificationDeliveryStatus,
} from './notification.types';
import { NotificationsModule } from './notifications.module';
import { PrismaNotificationStore } from './prisma-notification.store';

const flush = () => new Promise((resolve) => setImmediate(resolve));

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

/** Wiring test: no database, the store and configuration are replaced. */
describe('NotificationsModule wiring (hard case #5 through the real modules)', () => {
  async function build(smsDown: boolean) {
    const saved: {
      data: NewNotification;
      status: NotificationDeliveryStatus;
      attempts: NotificationAttemptRecord[];
    }[] = [];
    const store = {
      create: (data: NewNotification) => {
        saved.push({ data, status: 'PENDING', attempts: [] });
        return Promise.resolve(String(saved.length - 1));
      },
      recordAttempt: (id: string, attempt: NotificationAttemptRecord) => {
        saved[Number(id)].attempts.push(attempt);
        return Promise.resolve();
      },
      setStatus: (id: string, status: NotificationDeliveryStatus) => {
        saved[Number(id)].status = status;
        return Promise.resolve();
      },
    };
    const config = {
      get: (key: string) =>
        Promise.resolve(
          key === 'notification.retry_delays_minutes' ? '[1,5,15]' : '3',
        ),
    };
    const sms = new MockSmsProvider();
    sms.setDown(smsDown);
    const sleep = jest.fn().mockResolvedValue(undefined);

    const moduleRef = await Test.createTestingModule({
      imports: [PaymentEventsModule, NotificationsModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(ConfigurationService)
      .useValue(config)
      .overrideProvider(PrismaNotificationStore)
      .useValue(store)
      .overrideProvider(SMS_PROVIDER)
      .useValue(sms)
      .overrideProvider(NOTIFICATION_SLEEP)
      .useValue(sleep)
      .compile();
    await moduleRef.init();

    return { moduleRef, saved, sms, sleep };
  }

  it('a published payment event reaches the notification observer', async () => {
    const { moduleRef, saved, sms } = await build(false);

    moduleRef.get(PaymentEventPublisher).publish(paymentCompleted);
    await flush();

    expect(sms.sent).toEqual([
      { recipientId: 'acc-1', body: 'Your payment of 352.50 EGP was completed.' },
    ]);
    expect(saved).toHaveLength(1);
    expect(saved[0].data.templateId).toBe('payment-completed-sms');
    expect(saved[0].status).toBe('DELIVERED');
    await moduleRef.close();
  });

  it('with the SMS provider down: 4 attempts from configuration, then UNDELIVERED', async () => {
    const { moduleRef, saved, sleep } = await build(true);

    moduleRef.get(PaymentEventPublisher).publish(paymentCompleted);
    await flush();

    expect(saved[0].status).toBe('UNDELIVERED');
    expect(saved[0].attempts).toHaveLength(4);
    expect(sleep.mock.calls).toEqual([[60_000], [300_000], [900_000]]);
    await moduleRef.close();
  });

  it('stops listening when the module is closed', async () => {
    const { moduleRef, saved } = await build(false);
    const publisher = moduleRef.get(PaymentEventPublisher);

    await moduleRef.close();
    publisher.publish(paymentCompleted);
    await flush();

    expect(saved).toHaveLength(0);
  });
});
