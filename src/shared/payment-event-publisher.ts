import { Logger } from '@nestjs/common';
import type { PaymentEvent } from './payment-events';

/** Anything that wants to react to payment events (notifications, audit...). */
export interface PaymentEventObserver {
  handle(event: PaymentEvent): Promise<void> | void;
}

/**
 * The "subject" of the Observer pattern. Payment code publishes an event and
 * does not know who listens. Observers are started but never awaited, so a
 * slow or failing observer can neither block nor break the payment.
 */
export class PaymentEventPublisher {
  private readonly observers = new Set<PaymentEventObserver>();
  private readonly logger = new Logger(PaymentEventPublisher.name);

  /** Returns a function that removes this observer again. */
  subscribe(observer: PaymentEventObserver): () => void {
    this.observers.add(observer);
    return () => {
      this.observers.delete(observer);
    };
  }

  publish(event: PaymentEvent): void {
    for (const observer of [...this.observers]) {
      // Promise.resolve().then(...) also catches observers that throw
      // synchronously, not only the ones that return a rejected promise.
      void Promise.resolve()
        .then(() => observer.handle(event))
        .catch((error: unknown) => {
          this.logger.error(
            `Observer failed on ${event.type}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });
    }
  }
}
