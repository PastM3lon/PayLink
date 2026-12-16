import { INestApplication } from '@nestjs/common';
import { PaymentState } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { money } from '../../shared/money';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import {
  createFixtureScope,
  createTestAccount,
  createTestPayment,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { MockSmsProvider } from './mock-sms.provider';
import { NOTIFICATION_SLEEP, SMS_PROVIDER } from './notification.tokens';

describe('Notifications on MySQL (hard case #5: SMS provider is down)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let publisher: PaymentEventPublisher;
  let sms: MockSmsProvider;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    sms = new MockSmsProvider();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SMS_PROVIDER)
      .useValue(sms)
      // Do not really wait 1, 5 and 15 minutes between attempts.
      .overrideProvider(NOTIFICATION_SLEEP)
      .useValue(() => Promise.resolve())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    publisher = app.get(PaymentEventPublisher);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    sms.sent.length = 0;
  });

  afterEach(async () => {
    const paymentIds = [...fixtures.paymentIds];
    await prisma.notificationAttempt.deleteMany({
      where: { notification: { paymentId: { in: paymentIds } } },
    });
    await prisma.notification.deleteMany({
      where: { paymentId: { in: paymentIds } },
    });
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  async function waitUntilSettled(paymentId: string) {
    for (let i = 0; i < 100; i++) {
      const notification = await prisma.notification.findFirst({
        where: { paymentId },
        include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
      });
      if (notification && notification.status !== 'PENDING') {
        return notification;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Notification did not settle in time');
  }

  async function completedPayment() {
    const { accountId } = await createTestAccount(prisma, fixtures);
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      accountId,
      '352.50',
    );
    await prisma.payment.update({
      where: { id: paymentId },
      data: { state: PaymentState.COMPLETED },
    });
    return { accountId, paymentId };
  }

  it('keeps the payment completed, tries 4 times and marks the SMS UNDELIVERED', async () => {
    const { accountId, paymentId } = await completedPayment();
    sms.setDown(true);

    publisher.publish({
      type: 'PaymentCompleted',
      payload: {
        paymentId,
        accountId,
        amount: money('352.50'),
        currency: 'EGP',
        occurredAt: new Date(),
      },
    });
    const notification = await waitUntilSettled(paymentId);

    expect(notification.status).toBe('UNDELIVERED');
    expect(notification.attempts.map((a) => a.attemptNumber)).toEqual([
      1, 2, 3, 4,
    ]);
    expect(notification.attempts.every((a) => !a.success)).toBe(true);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    expect(payment.state).toBe(PaymentState.COMPLETED);
  });

  it('marks the SMS DELIVERED after one attempt when the provider works', async () => {
    const { accountId, paymentId } = await completedPayment();
    sms.setDown(false);

    publisher.publish({
      type: 'PaymentCompleted',
      payload: {
        paymentId,
        accountId,
        amount: money('352.50'),
        currency: 'EGP',
        occurredAt: new Date(),
      },
    });
    const notification = await waitUntilSettled(paymentId);

    expect(notification.status).toBe('DELIVERED');
    expect(notification.attempts).toHaveLength(1);
    expect(sms.sent).toHaveLength(1);
  });
});
