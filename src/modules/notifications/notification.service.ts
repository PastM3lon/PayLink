import type { PaymentEvent } from '../../shared/payment-events';
import type {
  ChannelProvider,
  NotificationSettings,
  NotificationStore,
} from './notification.types';

/**
 * Sends the customer a message about a payment result and retries when the
 * provider is down. It never throws because of a delivery problem: a failing
 * SMS must not affect the payment (hard case #5).
 */
export class NotificationService {
  constructor(
    private readonly provider: ChannelProvider,
    private readonly store: NotificationStore,
    private readonly settings: NotificationSettings,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  async handle(event: PaymentEvent): Promise<void> {
    const { paymentId, accountId } = event.payload;
    const body = this.buildBody(event);

    const notificationId = await this.store.create({
      paymentId,
      recipientId: accountId,
      channel: 'SMS',
      body,
    });

    const delivered = await this.deliverWithRetry(
      notificationId,
      accountId,
      body,
    );

    await this.store.setStatus(
      notificationId,
      delivered ? 'DELIVERED' : 'UNDELIVERED',
    );
  }

  /** Returns true as soon as one attempt succeeds, false when all fail. */
  private async deliverWithRetry(
    notificationId: string,
    recipientId: string,
    body: string,
  ): Promise<boolean> {
    const delays = this.settings.retryDelaysMs;
    const maxAttempts = delays.length + 1; // first try + one per retry delay

    for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber++) {
      try {
        await this.provider.send(recipientId, body);
        await this.store.recordAttempt(notificationId, {
          attemptNumber,
          success: true,
        });
        return true;
      } catch (error) {
        await this.store.recordAttempt(notificationId, {
          attemptNumber,
          success: false,
          error: error instanceof Error ? error.message : String(error),
        });
        if (attemptNumber < maxAttempts) {
          await this.sleep(delays[attemptNumber - 1]);
        }
      }
    }
    return false;
  }

  private buildBody(event: PaymentEvent): string {
    const amount = `${event.payload.amount.toFixed(2)} ${event.payload.currency}`;
    switch (event.type) {
      case 'PaymentCompleted':
        return `Your payment of ${amount} was completed.`;
      case 'PaymentFailed':
        return `Your payment of ${amount} failed. Your money was returned.`;
      case 'PaymentRejected':
        return `Your payment of ${amount} was rejected.`;
    }
  }
}
