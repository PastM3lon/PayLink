import type { JobsOptions } from 'bullmq';
import type { PaymentEventObserver } from '../../../shared/payment-event-publisher';
import type { PaymentEvent } from '../../../shared/payment-events';
import {
  loadNotificationSettings,
  type NotificationConfigReader,
} from '../notification-settings';
import {
  NOTIFICATION_BACKOFF_TYPE,
  NOTIFICATION_JOB_NAME,
  notificationJobId,
  serializePaymentEvent,
  type NotificationJobData,
} from './notification-job';

const ONE_DAY_SECONDS = 24 * 60 * 60;
const SEVEN_DAYS_SECONDS = 7 * ONE_DAY_SECONDS;

/** The part of a BullMQ Queue that this observer uses. */
export interface NotificationJobQueue {
  add(
    name: string,
    data: NotificationJobData,
    options: JobsOptions,
  ): Promise<unknown>;
}

/**
 * Broker version of the notification observer. It does not send anything: it
 * puts the event in the queue and returns at once. A separate worker process
 * sends the SMS and does the retries, so the API never waits for the SMS
 * provider, and queued work survives a restart of the API.
 */
export class NotificationQueueObserver implements PaymentEventObserver {
  constructor(
    private readonly queue: NotificationJobQueue,
    private readonly config: NotificationConfigReader,
  ) {}

  async handle(event: PaymentEvent): Promise<void> {
    const { retryDelaysMs } = await loadNotificationSettings(this.config);
    await this.queue.add(
      NOTIFICATION_JOB_NAME,
      { event: serializePaymentEvent(event), retryDelaysMs },
      {
        jobId: notificationJobId(event),
        attempts: retryDelaysMs.length + 1, // first try + one per retry delay
        backoff: { type: NOTIFICATION_BACKOFF_TYPE },
        removeOnComplete: { age: ONE_DAY_SECONDS },
        removeOnFail: { age: SEVEN_DAYS_SECONDS },
      },
    );
  }
}
