# Evidence Index

This folder stores verification outputs referenced by the final report and
CI/CD documentation.

## Wallet hold stress evidence

`wallet-hold-stress-report.json` records a 15-round,
15-concurrent-holds-per-round MySQL integration stress test from **2026-12-18**
(started at 2026-12-18T19:57:29Z).
It is historical evidence, not a current result. Rerun it against the intended
live local MySQL test database before citing any numbers in the final report.
From the repository root in PowerShell, with MySQL running and `DATABASE_URL`
configured for the test database, run:

```powershell
npx jest --runInBand src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts
git diff --check
```

The checked-in report records 225 attempts: 15 holds succeeded and 210 returned
insufficient funds. It records no rejected transactions, lock-wait timeouts, or
negative balances; each round finished with EGP 400.00 available and EGP 600.00
held. Treat these figures as results from the 2026-12-18 run until the rerun
produces a fresh report.

## Domain-only coverage (NFR-6)

`npm run test:coverage:domain` writes Jest's summary to
`docs/evidence/domain-coverage/coverage-summary.json`. The current configured
collection is `src/modules/accounts-wallet/wallet.service.ts`,
`src/modules/fraud/rules/{amount-range,blocked-account,daily-limit,velocity}.rule.ts`,
`src/modules/fraud/rules/daily-total.query.ts`, `src/modules/fees/**/*.ts`,
`src/modules/payment-processing/**/*state-machine*.ts`, and
`src/modules/reconciliation/**/*.ts`. This is a selected subset, not coverage
of all domain logic; payment-flow orchestration, controllers, notifications,
biller adapters, and Prisma infrastructure are not included.

The checked-in summary at
[`domain-coverage/coverage-summary.json`](./domain-coverage/coverage-summary.json)
records 291 of 336 lines covered (86.6%) and 67.75% branch coverage. That
summary predates the current collection scope and is **not** the current-scope
result. Jest enforces a 71% global line threshold for the selected files;
passing this command does not prove 70% coverage across all domain logic.

The older `domain-coverage-baseline/coverage-summary.json` records 301 of 347
lines covered (86.74%) for an earlier scope; keep it for historical reference
only and do not cite it as current CI coverage. CI uploads
`docs/evidence/domain-coverage` as the `domain-coverage` artifact, so
regenerate the summary after the latest run before citing any percentage as
current.


## Handoff and migration notes (historical)

- **B:** All audit producers use `AuditLog.record(entry, tx?)`; pass the payer
  as `ownerAccountId` when the subject cannot resolve it automatically.
- **C:** Account and wallet audit entries carry the affected account as owner.
  The new audit ownership column is nullable and indexed; keep owner assignment
  explicit for system-written records.
- **D:** Use the `AuditLog` public API only (`record`, `listAll`,
  `listForOwner`). Keep the audit ownership migration and the CI coverage artifact
  path (`docs/evidence/domain-coverage`) synchronized. Configuration updates
  audit old/new values and invalidate the cache after commit.
- The migration was applied to the configured MySQL database. Empty-database
  execution could not be verified because the configured MySQL user lacked
  permission to create a disposable database.