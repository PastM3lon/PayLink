# Wallet hold stress evidence

`wallet-hold-stress-report.json` was produced by running the 15-round,
15-concurrent-holds-per-round MySQL integration stress test:

```sh
npm test -- --runInBand src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts
```

Across 225 attempts, 15 holds succeeded and 210 returned insufficient funds.
There were no rejected transactions, lock-wait timeouts, or negative balances;
each round finished with EGP 400.00 available and EGP 600.00 held.

## Domain coverage baseline

`domain-coverage-baseline/coverage-summary.json` is the initial Jest domain
coverage snapshot, generated with `npm run test:coverage:domain`. Coverage
includes wallet service and fraud rules; the configured fees and payment
state-machine paths are reserved for domain code when those modules exist.
The baseline reports 83.98% statements, 86.74% lines, 97.91% functions, and
67.48% branches across the current collected files.
Controllers, adapters, and Prisma glue are excluded. Ledger behavior is
currently implemented in `wallet.service.ts`, so it is covered through that
file rather than the excluded Prisma-backed repository. Keep the same
`collectCoverageFrom` paths in any future CI coverage step. This snapshot is a
baseline, not a claim that the 70% domain coverage target has been met.

## Monday-morning handoff

- **B:** All audit producers use `AuditLog.record(entry, tx?)`; pass the payer
  as `ownerAccountId` when the subject cannot resolve it automatically.
- **C:** Account and wallet audit entries carry the affected account as owner.
  The new audit ownership column is nullable and indexed; keep owner assignment
  explicit for system-written records.
- **D:** Use the `AuditLog` public API only (`record`, `listAll`,
  `listForOwner`). Review the owner-column migration and keep the coverage path
  list synchronized with CI. Configuration updates audit old/new values and
  invalidate the cache after commit.
- The migration was applied to the configured MySQL database. Empty-database
  execution could not be verified because the configured MySQL user lacks
  permission to create a disposable database.
