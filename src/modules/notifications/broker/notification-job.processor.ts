import { renderPaymentNotification } from '../notification-templates';
import type { ChannelProvider, NotificationStore } from '../notification.types';
import {
  deserializePaymentEvent,
  type NotificationJobData,
} from './notification-job';

/** The part of a BullMQ job that the processor uses. */
export interface NotificationJob {
  /** Number of attempts that already failed (0 on the first attempt). */
  attemptsMade: number;
  data: NotificationJobData;
  updateData(data: NotificationJobData): Promise<void>;
}

/**
 * Runs ONE delivery attempt per call. When the attempt fails it throws, and
 * BullMQ calls it again after the configured delay. After the last attempt
 * it marks the notification UNDELIVERED and finishes without throwing.
 */
export class NotificationJobProcessor {
  constructor(
    private readonly provider: ChannelProvider,
    private readonly store: NotificationStore,
  ) {}

  async process(job: NotificationJob): Promise<void> {
    const event = deserializePaymentEvent(job.data.event);
    const { paymentId, accountId } = event.payload;
    const { templateId, body } = renderPaymentNotification(event);

    let notificationId = job.data.notificationId;
    if (!notificationId) {
      notificationId = await this.store.create({
        paymentId,
        recipientId: accountId,
        channel: 'SMS',
        templateId,
        body,
      });
      await job.updateData({ ...job.data, notificationId });
    }

    const attemptNumber = job.attemptsMade + 1;
    const maxAttempts = job.data.retryDelaysMs.length + 1;

    let failure: string | undefined;
    try {
      await this.provider.send(accountId, body);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }

    if (failure === undefined) {
      await this.store.recordAttempt(notificationId, {
        attemptNumber,
        success: true,
      });
      await this.store.setStatus(notificationId, 'DELIVERED');
      return;
    }

    await this.store.recordAttempt(notificationId, {
      attemptNumber,
      success: false,
      error: failure,
    });
    if (attemptNumber >= maxAttempts) {
      await this.store.setStatus(notificationId, 'UNDELIVERED');
      return;
    }
    throw new Error(failure); // makes BullMQ retry after the next delay
  }
}
