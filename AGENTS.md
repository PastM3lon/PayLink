# Guidance for AI contributors

## Project status and stack

PayLink is a bill-payment and wallet project. This repository currently contains design documents, not an implemented application. Do not describe planned modules or targets below as implemented features.

The application stack is unresolved in the repository: older prompt-log entries describe Node.js, while `docker/Dockerfile` uses `python:3.12` and runs `python main.py`; no `main.py` is present. The README contains only the project name. Do not choose or assume a stack until the team resolves this conflict.

Confirmed repository gaps:

- `docs/requirements.md` is empty.
- `docker/Docker-compose.yml` and `testing/ci.yml` are empty.
- No application source tree, dependency manifest, or documented application setup/build/test command is present.

## Intended architecture

The intended shape is a modular monolith with clear boundaries:

- Accounts and Wallet
- Biller Catalog
- Payment Processing
- Biller Integration
- Fees and Commissions
- Notifications
- Fraud Checks
- Reconciliation

Biller adapters hide provider-specific protocols and normalize results. A future ElectroCo API v2 change should be isolated to its adapter and configuration, not spread through payment-domain code.

Inquiry and payment are separate requests. Require a fresh inquiry only for a biller/service that supports live inquiry, and bind that result to one payment attempt. NetCo has no live inquiry, and top-ups do not use inquiry.

## Domain rules to preserve

- Represent money with exact decimals, never floating point. Derive balances from ledger entries and record every money movement. A hold reserves funds; it is not a final charge.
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

The brief's targets are at least 20 documented REST endpoints; at least 10 database tables with migrations; CI; Docker Compose; tests for eight hard cases; at least five justified design patterns; 100 payments per second; 70% domain coverage; and auditability. Treat each as a target unless repository code and configuration demonstrate that it exists. In particular, the current CI and Compose files are empty.

## Working in this repository

There is no verified application setup, build, or test command yet. Do not invent one or claim tests passed. Useful repository checks are:

```sh
git status --short --branch
git diff --check
```

Before changing anything, inspect the relevant files and current working tree. Preserve existing user changes, make focused edits, and update directly related tests or documentation when appropriate. For design-only changes, validate the exact diagram or documentation requirement without running nonexistent application tests. Report what changed, what you checked, and any unresolved conflict or gap. Do not commit, push, or deploy unless asked.
