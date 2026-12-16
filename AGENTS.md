# Guidance for AI contributors

## Project status and stack

The application source is a TypeScript/NestJS backend using Prisma ORM, MySQL, and `decimal.js`. Implemented source includes account registration and identity handling, configuration access and admin updates, ledger-derived wallet balances, holds and top-ups, fraud rules, and immutable audit writing/reading. Payment processing, biller integrations, fees and commissions, reconciliation, and notifications are not complete; do not describe them as implemented.

The container setup is not aligned with the application source: `docker/Dockerfile` still targets Python and refers to a missing `main.py`, while the repository also contains non-empty Docker Compose files. Resolve this deployment inconsistency before relying on the Dockerfile. `docs/requirements.md` contains the product requirements; `testing/ci.yml` is not present.

## Architecture and boundaries

The intended application shape is a modular monolith with clear boundaries:

- Accounts and Wallet
- Biller Catalog
- Payment Processing
- Biller Integration
- Fees and Commissions
- Notifications
- Fraud Checks
- Reconciliation

Public module contracts belong in `src/modules/<module>/index.ts`. Import another module's public API through its barrel rather than reaching into its implementation files. Biller adapters should hide provider-specific protocols and normalize results. A future ElectroCo API v2 change should be isolated to its adapter and configuration.

Inquiry and payment are separate requests. Require a fresh inquiry only for a biller/service that supports live inquiry, and bind it to one payment attempt. NetCo has no live inquiry, and top-ups do not use inquiry.

## Domain rules to preserve

- Represent money with `Decimal`, never floating point. Derive balances from ledger entries and record every money movement. A hold reserves funds; it is not a final charge.
- Payment states are `Initiated`, `FundsHeld`, `SentToBiller`, `Completed`, `Rejected`, `Failed`, `Unknown`, and `Refunded`. `Completed`, `Rejected`, and `Refunded` are final. Never automatically release funds for an `Unknown` payment.
- Daily payment limits are 5,000 EGP for basic accounts and 30,000 EGP for verified accounts. A single payment must be between 5 and 10,000 EGP.
- Fees: electricity and water are 2.50 EGP fixed; mobile is 1.5% with a 1 EGP minimum; internet is 2 EGP for amounts up to and including 200 EGP, otherwise 4 EGP.
- A promotion makes one configured biller's fee zero on dates inclusive of its configured start and end dates.
- Agent commission is 40% of the fee and is credited only when the payment completes.
- More than 5 payments in 60 seconds triggers a 10-minute block.
- A live biller timeout is 10 seconds; the payment then becomes `Unknown`. Re-query eligible `Unknown` payments after 1, 5, and 15 minutes, then wait for reconciliation. TopUpNet has no 10-second timeout and stays `SentToBiller` until its callback.
- Preserve idempotency, callback deduplication, concurrency safety, and audit records. Retry failed notifications three times, then mark them undelivered.

Provider formats:

- ElectroCo: REST/JSON
- AquaCo: SOAP-style XML
- TopUpNet: asynchronous REST/JSON callbacks
- NetCo: optional daily CSV with next-morning results

## Delivery targets, not verified features

Treat the brief's targets as targets unless code and configuration demonstrate them: at least 20 documented REST endpoints; at least 10 database tables with migrations; CI; tests for eight hard cases; five justified design patterns; 100 payments per second; and 70% domain coverage. Do not infer completion from the existence of a target, a plan, or a partial implementation.

## Development and test workflow

- Keep integration fixtures under `test/`, separate from `prisma/seed.ts`. Fixture reset must only remove records owned by its fixture scope; do not clear a developer's database or demo seed data.
- Integration and Supertest suites require MySQL configured through `DATABASE_URL`. Run them serially to avoid cross-suite interference.
- Useful checks:

```sh
npm test -- --runInBand
npm run lint
npm run build
npx tsc --noEmit -p tsconfig.json
git diff --check
```

- Swagger UI is served at `/docs`; the generated OpenAPI document is at `/docs-json`.
- Before changing anything, inspect the relevant files and current working tree. Preserve user changes, make focused edits, and update directly related tests or documentation. Do not commit, push, or deploy unless asked.
