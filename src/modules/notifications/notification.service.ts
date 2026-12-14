import type { PaymentEvent } from '../../shared/payment-events';
import type {
  ChannelProvider,
  NotificationSettings,
  NotificationStore,
} from './notification.types';

/**
 * Skeleton only: the failing test comes first (TDD, step "red").
 * The real behaviour is written in the next commit.
 */
export class NotificationService {
  constructor(
    private readonly provider: ChannelProvider,
    private readonly store: NotificationStore,
    private readonly settings: NotificationSettings,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  async handle(event: PaymentEvent): Promise<void> {
    void event;
    void this.provider;
    void this.store;
    void this.settings;
    void this.sleep;
    throw new Error('not implemented');
  }
}
