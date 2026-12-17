import { Inject, Injectable } from '@nestjs/common';
import { ConfigurationService } from '../configuration';
import type { PaymentEventObserver } from '../../shared/payment-event-publisher';
import type { PaymentEvent } from '../../shared/payment-events';
import { loadNotificationSettings } from './notification-settings';
import { NotificationService } from './notification.service';
import { NOTIFICATION_SLEEP, SMS_PROVIDER } from './notification.tokens';
import type { ChannelProvider } from './notification.types';
import { PrismaNotificationStore } from './prisma-notification.store';

/**
 * The Observer that is subscribed to the payment event publisher. It reads
 * the retry rules from configuration on every event, so an admin can change
 * them without redeploying.
 */
@Injectable()
export class NotificationObserver implements PaymentEventObserver {
  constructor(
    @Inject(SMS_PROVIDER) private readonly provider: ChannelProvider,
    private readonly store: PrismaNotificationStore,
    private readonly config: ConfigurationService,
    @Inject(NOTIFICATION_SLEEP)
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  async handle(event: PaymentEvent): Promise<void> {
    const settings = await loadNotificationSettings(this.config);
    await new NotificationService(
      this.provider,
      this.store,
      settings,
      this.sleep,
    ).handle(event);
  }
}
