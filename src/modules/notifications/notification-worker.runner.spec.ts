import { MockSmsProvider } from './mock-sms.provider';
import { NotificationWorkerRunner } from './notification-worker.runner';
import type { PrismaNotificationStore } from './prisma-notification.store';

describe('NotificationWorkerRunner', () => {
  const original = process.env.REDIS_URL;

  afterEach(() => {
    if (original === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = original;
  });

  it('refuses to start without REDIS_URL instead of silently doing nothing', () => {
    delete process.env.REDIS_URL;
    const runner = new NotificationWorkerRunner(
      new MockSmsProvider(),
      {} as PrismaNotificationStore,
    );

    expect(() => runner.onModuleInit()).toThrow('REDIS_URL is required');
  });
});
