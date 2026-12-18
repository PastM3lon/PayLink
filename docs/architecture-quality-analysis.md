# Architecture quality analysis: performance, availability, modifiability

Date: 2026-12-17. Scope: the architecture in ADR-001 to ADR-004.
This page separates what was **measured** from what is **reasoned**.

## Performance

**Target (NFR-2):** 100 payments per second for 1 minute against the mock
billers, with the mock response times of the brief.

- *Measured:* concurrency on one wallet. 15 rounds of 15 simultaneous holds:
  1 winner and 14 `insufficient funds` per round, 0 negative balances, 0
  lock-wait timeouts (`docs/evidence/wallet-hold-stress-report.json`).
- *Reasoned:* a payment costs one short database transaction (hold, ledger,
  payment, audit), then a call to the biller. By Little's law the number of
  requests in flight is rate x latency. With an even mix, about 33 payments per
  second go to each biller. AquaCo answers in 2 to 4 seconds, so about
  100 requests wait on AquaCo at any moment, and up to 330 if every call runs
  to the 10-second timeout. The application must not hold a database
  connection or transaction while it waits for a biller. This is the main
  design constraint for the Payment Processing module.
- The receipt SMS adds almost nothing to a payment: the API only adds a job to
  Redis, and the worker does the rest.
- *Not measured yet:* the 100 payments per second test, because it needs
  Payment Processing and the billers running together. It is reported as not
  done rather than assumed to pass.

## Availability

- **Biller outage (NFR-3):** each biller has its own adapter, and every call
  has a timeout that aborts the request. In the payment flow a timeout leaves
  the payment `Unknown` and the money held. The payment flow is wired to the
  biller adapters, and hard-case integration tests exercise ElectroCo and
  AquaCo mocks. The NFR-3 target—50 requests per second to the available billers
  during a 30-second ElectroCo outage—has not been tested.
- **SMS provider outage (hard case 5):** *tested*. The payment completes, 4
  attempts are made, the notification ends `UNDELIVERED`.
- **API restart:** queued notifications survive, because they live in Redis
  (append-only file on a volume).
- **Worker down:** jobs wait in the queue and are processed when it returns
  (tested).
- **Redis down:** the API cannot enqueue. The error is logged and the payment
  is not affected, but those notifications are lost (see the dual-write risk in
  ADR-002).
- **Single points of failure:** one MySQL, one Redis and one host. This is
  acceptable for a local deployment and would not be for production; the
  deployment comparison shows the managed options.
- **Bad deployment:** the pipeline checks `/health` after deploying and rolls
  the application and worker back to the previous image if it fails. The
  rollback does not undo database migrations.

## Modifiability

- **New biller (NFR-4, hard case 8):** a biller that uses an existing protocol
  needs configuration only. A new protocol needs a new adapter registered in the
  Biller Integration factory, plus one new value in the `BillerProtocol`
  database enum, which is a migration outside that module. Payment Processing
  depends only on the `BillerGateway` interface. To be demonstrated by the
  change report.
- **ElectroCo v2:** the change is limited to the ElectroCo adapter, its wire
  contract test, and the ElectroCo mock; no other application module changed.
  The final report should list those exact files.
- **New notification channel (push, email):** a new class implementing the
  `ChannelProvider` interface and one registration; templates are in one file.
- **Changing the broker:** the broker is used in two places, the producer
  (`notification-queue.observer.ts`) and the consumer
  (`notification-worker.ts`). A different broker replaces those, not the
  notification rules.
- **Rules in configuration:** retry delays and counts, fees and limits are read
  from configuration, so they change without redeploying (FR-24).

## Weak points to name honestly

1. The 100 payments per second target is not measured.
2. At-least-once delivery can send a duplicate SMS in rare crash cases.
3. Events can be lost between the database commit and the publish (no outbox).
4. Module ownership of tables is a convention, not enforced by the database.
