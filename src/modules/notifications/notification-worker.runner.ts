import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { Worker } from 'bullmq';
import {
  NOTIFICATION_QUEUE_NAME,
  type NotificationJobData,
} from './broker/notification-job';
import { NotificationJobProcessor } from './broker/notification-job.processor';
import { startNotificationWorker } from './broker/notification-worker';
import { redisConnectionFromUrl } from './broker/redis-connection';
import { SMS_PROVIDER } from './notification.tokens';
import type { ChannelProvider } from './notification.types';
import { PrismaNotificationStore } from './prisma-notification.store';

/** Starts the queue consumer when the worker process starts. */
@Injectable()
export class NotificationWorkerRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationWorkerRunner.name);
  private worker?: Worker<NotificationJobData>;

  constructor(
    @Inject(SMS_PROVIDER) private readonly provider: ChannelProvider,
    private readonly store: PrismaNotificationStore,
  ) {}

  onModuleInit(): void {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      throw new Error('REDIS_URL is required to run the notifications worker');
    }
    this.worker = startNotificationWorker({
      connection: redisConnectionFromUrl(redisUrl),
      queueName: NOTIFICATION_QUEUE_NAME,
      processor: new NotificationJobProcessor(this.provider, this.store),
    });
    this.logger.log(`Consuming queue "${NOTIFICATION_QUEUE_NAME}"`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }
}
