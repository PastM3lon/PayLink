import {
  Inject,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaModule } from '../../prisma/prisma.module';
import {
  PaymentEventPublisher,
  type PaymentEventObserver,
} from '../../shared/payment-event-publisher';
import { ConfigurationModule, ConfigurationService } from '../configuration';
import {
  NOTIFICATION_QUEUE_NAME,
  type NotificationJobData,
} from './broker/notification-job';
import { NotificationQueueObserver } from './broker/notification-queue.observer';
import { redisConnectionFromUrl } from './broker/redis-connection';
import { MockSmsProvider } from './mock-sms.provider';
import { NotificationObserver } from './notification.observer';
import {
  NOTIFICATION_OBSERVER,
  NOTIFICATION_QUEUE,
  NOTIFICATION_SLEEP,
  SMS_PROVIDER,
} from './notification.tokens';
import { PrismaNotificationStore } from './prisma-notification.store';

/**
 * Two ways to deliver, chosen by the REDIS_URL environment variable:
 * - not set: the observer sends the SMS inside the API process (simple mode)
 * - set: the observer only puts the event in a Redis queue, and the separate
 *   notifications worker (NotificationsWorkerModule) sends and retries
 */
@Module({
  imports: [PrismaModule, ConfigurationModule],
  providers: [
    { provide: SMS_PROVIDER, useClass: MockSmsProvider },
    {
      provide: NOTIFICATION_SLEEP,
      useValue: (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
    },
    {
      provide: NOTIFICATION_QUEUE,
      useFactory: (): Queue<NotificationJobData> | null =>
        process.env.REDIS_URL
          ? new Queue<NotificationJobData>(NOTIFICATION_QUEUE_NAME, {
              connection: redisConnectionFromUrl(process.env.REDIS_URL),
            })
          : null,
    },
    PrismaNotificationStore,
    NotificationObserver,
    {
      provide: NOTIFICATION_OBSERVER,
      inject: [NOTIFICATION_QUEUE, ConfigurationService, NotificationObserver],
      useFactory: (
        queue: Queue<NotificationJobData> | null,
        config: ConfigurationService,
        inProcess: NotificationObserver,
      ): PaymentEventObserver =>
        queue ? new NotificationQueueObserver(queue, config) : inProcess,
    },
  ],
  exports: [SMS_PROVIDER],
})
export class NotificationsModule implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsModule.name);
  private unsubscribe?: () => void;

  constructor(
    private readonly publisher: PaymentEventPublisher,
    @Inject(NOTIFICATION_OBSERVER)
    private readonly observer: PaymentEventObserver,
    @Inject(NOTIFICATION_QUEUE)
    private readonly queue: Queue<NotificationJobData> | null,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.publisher.subscribe(this.observer);
    this.logger.log(
      this.queue
        ? 'Notifications are sent through the Redis queue (worker process)'
        : 'Notifications are sent inside this process (no REDIS_URL)',
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.unsubscribe?.();
    await this.queue?.close();
  }
}
