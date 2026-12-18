# Pattern note: Observer (notifications)

Pattern owner: Member D. Status: implemented, tested, used by Payment Processing.

## 1. The problem

When a payment reaches a final result, the customer must get a message, and
later other parts (audit reports, analytics) may want to react too. If Payment
Processing called the notification code directly, three things would go wrong:

- the payment code would depend on notifications, so a change in SMS code could
  break payments;
- a slow or failing SMS provider could slow or fail the payment, which hard case
  5 forbids;
- every new listener would need an edit in the payment code (against NFR-4,
  modifiability).

## 2. The code before

Illustrative: this is the direct-call design we started from, not code that was
committed.

```ts
// inside the payment flow
await this.paymentRepository.markCompleted(payment);
await this.notificationService.handle({ type: 'PaymentCompleted', payload }); // waits for the SMS
```

## 3. The AI refactoring prompt and answer

Prompt:

> **Role:** Backend architect for a NestJS payment system.
> **Context:** After a payment result, a notification module must send an SMS. It
> must not be called directly from payment code, and a failing SMS provider must
> never affect the payment.
> **Task:** Apply the Observer pattern so the notification module listens to
> payment events.
> **Constraints:** TDD (failing tests first). Observers must not block the
> publisher and must not break it when they fail.
> **Output format:** A small publisher class with subscribe and publish, and tests.

Answer (summary): a `PaymentEventPublisher` with `subscribe(observer)`, which
returns an unsubscribe function, and `publish(event)`, which starts every observer
without waiting and catches their errors. Four tests were written first: delivery
to every observer, unsubscribe, a failing observer does not stop the others, and a
stuck observer does not block the others. Commits: `e63637f` (tests, red) then
`c346d98` (code, green).

## 4. My critique of the answer

- **Risky: events can be lost.** `publish` does not wait, and the event lives only
  in memory. If the process stops while an observer is working, that notification
  is gone. This is what led to ADR-004 (the Redis queue).
- **Risky: failures are only logged.** An observer that fails produces one error
  log line and nothing else. Nobody is told that a customer did not get a message.
- **Risky under load: no limit.** `publish` starts all observers at once. With the
  first in-process version of notifications, each event kept a pending retry (up to
  15 minutes), so a burst of payments would pile up in memory. The queue fixed
  this, because the API only adds a job and the worker controls the pace.

## 5. The final code

`src/shared/payment-event-publisher.ts`:

```ts
export interface PaymentEventObserver {
  handle(event: PaymentEvent): Promise<void> | void;
}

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
```

Who publishes and who listens:

- **Publisher side:** `payment-flow.service.ts` calls `this.publisher.publish(...)`
  through `publishCompleted`, `publishFailed` and `publishRejected`. It knows
  nothing about notifications.
- **Observer side:** `NotificationsModule` subscribes one observer when the module
  starts and unsubscribes it when it stops. Which observer it is depends on
  configuration: the in-process one, or `NotificationQueueObserver` (puts a job in
  Redis). Both implement the same interface, so the payment code did not change
  when the delivery moved to a queue. That is the benefit of the pattern in this
  project.

## 6. Where the pattern lives

| Pattern | Role | Files |
|---|---|---|
| Observer | Subject (publisher) and observer interface | `src/shared/payment-event-publisher.ts` |
| Observer | The events | `src/shared/payment-events.ts`, `src/shared/payment-events.module.ts` |
| Observer | Concrete observers | `src/modules/notifications/notification.observer.ts`, `src/modules/notifications/broker/notification-queue.observer.ts` |
| Observer | Subscription | `src/modules/notifications/notifications.module.ts` |
| Observer | Publisher caller | `src/modules/payment-processing/payment-flow.service.ts` |
| Tests | Pattern behaviour | `src/shared/payment-event-publisher.spec.ts`, `src/modules/notifications/notification.subscription.spec.ts`, `src/modules/notifications/notifications.module.spec.ts` |
