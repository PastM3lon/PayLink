# ADR-002: How modules communicate

- **Status:** Accepted and implemented
- **Date:** 2026-12-17
- **Decision owner:** Member D (architecture)

## Context

Modules must work together for one payment (fraud checks, hold, biller call,
confirmation, receipt). Some steps must be atomic and immediate (the money),
and some are side effects that must never block or break the payment (the
receipt SMS, reconciliation, audit reports).

## Options considered

| # | Option | For | Against |
|---|---|---|---|
| 1 | **Direct synchronous calls everywhere** | Simple, easy to follow and debug, transactions are easy | The payment waits for the SMS provider; a failing side effect can fail the payment |
| 2 | **Events and a broker for everything** | Fully decoupled | The money path becomes eventually consistent, so a double charge or a lost hold is possible if a message is lost or repeated; much harder to test |
| 3 | **Hybrid: synchronous calls for the money path, events for side effects** | Strong consistency where it matters, isolation where it is cheap | Two styles to understand |

## Decision

Option 3.

1. **Money path: synchronous calls, and every money movement in one database
   transaction.** Payment Processing calls Fraud Checks, then the wallet places
   the hold, then the biller is called through the `BillerGateway` interface
   owned by Payment Processing. Biller Integration provides one adapter per
   biller behind it (Adapter and Factory patterns). At the time of writing the
   adapters and the mock billers exist, but the payment flow still uses a fake
   gateway: connecting the two is pending. Each money movement (hold,
   confirm, release) is written in its own database transaction together with
   its audit record (`AuditLog.record(entry, tx)`), so a money movement never
   exists without its audit record (NFR-5).
2. **Side effects: events.** Payment Processing publishes one of
   `PaymentCompleted`, `PaymentFailed`, `PaymentRejected` on a shared
   `PaymentEventPublisher` (Observer pattern, `src/shared/`). Publishing does
   not wait for observers and never throws, so observers cannot break the
   payment (tested: a failing or never-finishing observer does not block).
3. **Asynchronous and must survive a restart: a message broker.** The
   Notifications observer puts the event in a Redis queue and a worker
   delivers it (ADR-004).

Biller callbacks (TopUpNet) enter through the API, are handed to Biller
Integration, and are applied to the payment by Payment Processing.

Confirmed in the code: `payment-flow.service.ts` publishes `PaymentCompleted`,
`PaymentFailed` or `PaymentRejected` after the database work of the payment is
done. A payment that ends in `Unknown` publishes nothing, because the customer
is not notified until the outcome is known.

## Consequences

- Good: hard case 5 holds by construction, because the payment never waits
  for the notification path.
- Good: adding another listener (for example a fraud-analytics module) needs no
  change in Payment Processing.
- Risk (dual write): the event is published after the database commit. If the
  process dies between the commit and the publish, that notification is lost.
  A transactional outbox table would remove this risk. It was not built
  because of time; reconciliation and support review are the safety net.
- Risk: the in-process publisher only reaches observers in the same process,
  which is why the notification side goes through the queue.
