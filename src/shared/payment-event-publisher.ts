import type { PaymentEvent } from './payment-events';

/** Anything that wants to react to payment events (notifications, audit...). */
export interface PaymentEventObserver {
  handle(event: PaymentEvent): Promise<void> | void;
}

/**
 * Skeleton only: the failing tests come first (TDD, step "red").
 * The real behaviour is written in the next commit.
 */
export class PaymentEventPublisher {
  subscribe(observer: PaymentEventObserver): () => void {
    void observer;
    throw new Error('not implemented');
  }

  publish(event: PaymentEvent): void {
    void event;
    throw new Error('not implemented');
  }
}
