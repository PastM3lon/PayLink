# ADR-001: Architecture style

- **Status:** Accepted (Notifications split is implemented; Reconciliation split is planned)
- **Date:** 2026-12-17
- **Decision owner:** Member D (architecture)

## Context

PayLink holds customers' money, so correctness matters more than anything
else (NFR-1: zero double charges, zero negative balances). The brief asks for
a layered or hexagonal modular monolith first, and then an evolution of
Notifications and Reconciliation to an event-driven or service-based style.
The team has four people and a few weeks, so operating many services is not
realistic.

The Phase 1 design (`docs/design/architecture_design.puml`) already fixed the
eight modules and a layered structure: REST API, business modules, database.

## Options considered

| # | Option | For | Against |
|---|---|---|---|
| 1 | **Modular monolith only** | One deployable, one database transaction can cover hold, ledger and audit, easy to test | A slow or failing SMS provider shares the process with payments; queued work is lost when the process restarts |
| 2 | **Microservices for every module** | Independent scaling and deployment | Payments would need distributed transactions (hold + ledger + audit) which is risky for money; much more infrastructure for a small team; harder to test |
| 3 | **Modular monolith, plus a separate worker for the asynchronous modules** | Money-critical modules stay in one transaction boundary; side effects (SMS, reconciliation) are isolated and can fail or restart without touching payments | Two kinds of process to run; an extra component (the broker) |

## Decision

Option 3.

- Accounts and Wallet, Biller Catalog, Payment Processing, Biller Integration,
  Fees and Commissions and Fraud Checks stay in one NestJS application
  (the **modular monolith**, layered: controllers, services, repositories).
- **Notifications** runs its delivery and retries in a **separate worker
  container** (`notifications-worker`), fed through a Redis queue
  (see ADR-004). The API only enqueues.
- **Reconciliation** is planned to follow the same pattern: the settlement
  file arrives as an event and a worker compares it with PayLink's records.

Status of Reconciliation on 18 December: the comparison logic and the service
are implemented and tested (`src/modules/reconciliation/`). Saving to the
database, the upload endpoint and the queue consumer are not built yet, so
Reconciliation is not event-driven yet.

## Consequences

- Good: payments keep strong consistency (one MySQL transaction), and an SMS
  outage cannot slow or break a payment (hard case 5).
- Good: the API and the worker use the same Docker image and the same code
  base, so there is one build and one pipeline.
- Cost: the local demo stack has seven long-running containers (app, worker,
  MySQL, Redis and three biller mocks), plus the one-shot migration and seed
  services. The Unknown-payment retry runner and Reconciliation worker are not
  included in Compose.
- Cost: the worker and the API share one database, so a schema change affects
  both. They are deployed together by the same pipeline.
- Revisit if: a module needs to scale independently of the API, or a second
  team takes over a module.
