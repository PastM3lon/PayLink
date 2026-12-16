import { Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import { ConfigurationModule } from '../configuration';
import { MockSmsProvider } from './mock-sms.provider';
import { NotificationObserver } from './notification.observer';
import { NOTIFICATION_SLEEP, SMS_PROVIDER } from './notification.tokens';
import { PrismaNotificationStore } from './prisma-notification.store';

@Module({
  imports: [PrismaModule, ConfigurationModule],
  providers: [
    { provide: SMS_PROVIDER, useClass: MockSmsProvider },
    {
      provide: NOTIFICATION_SLEEP,
      useValue: (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
    },
    PrismaNotificationStore,
    NotificationObserver,
  ],
  exports: [SMS_PROVIDER],
})
export class NotificationsModule implements OnModuleInit, OnModuleDestroy {
  private unsubscribe?: () => void;

  constructor(
    private readonly publisher: PaymentEventPublisher,
    private readonly observer: NotificationObserver,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.publisher.subscribe(this.observer);
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }
}
