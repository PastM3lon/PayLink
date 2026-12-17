import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { money } from '../../shared/money';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import type { PaymentCompleted } from '../../shared/payment-events';
import { PaymentEventsModule } from '../../shared/payment-events.module';
import { ConfigurationService } from '../configuration';
import { MockSmsProvider } from './mock-sms.provider';
import { NOTIFICATION_QUEUE, SMS_PROVIDER } from './notification.tokens';
import { NotificationsModule } from './notifications.module';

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

/** Wiring test of broker mode: the queue is replaced by a fake. */
describe('NotificationsModule in broker mode (queue configured)', () => {
  it('queues the event instead of sending the SMS inside the API process', async () => {
    const queue = {
      add: jest.fn().mockResolvedValue({}),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const sms = new MockSmsProvider();
    const moduleRef = await Test.createTestingModule({
      imports: [PaymentEventsModule, NotificationsModule],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(ConfigurationService)
      .useValue({
        get: (key: string) =>
          Promise.resolve(
            key === 'notification.retry_delays_minutes' ? '[1,5,15]' : '3',
          ),
      })
      .overrideProvider(NOTIFICATION_QUEUE)
      .useValue(queue)
      .overrideProvider(SMS_PROVIDER)
      .useValue(sms)
      .compile();
    await moduleRef.init();

    moduleRef.get(PaymentEventPublisher).publish(paymentCompleted);
    await flush();

    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(sms.sent).toHaveLength(0); // sending is the worker's job
    await moduleRef.close();
    expect(queue.close).toHaveBeenCalled();
  });
});
