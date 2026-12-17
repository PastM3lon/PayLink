import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { MockSmsProvider } from './mock-sms.provider';
import { NotificationWorkerRunner } from './notification-worker.runner';
import { SMS_PROVIDER } from './notification.tokens';
import { PrismaNotificationStore } from './prisma-notification.store';

/** Module of the separate notifications worker process (own container). */
@Module({
  imports: [PrismaModule],
  providers: [
    { provide: SMS_PROVIDER, useClass: MockSmsProvider },
    PrismaNotificationStore,
    NotificationWorkerRunner,
  ],
})
export class NotificationsWorkerModule {}
