# Evidence Index

This folder stores verification outputs referenced by the final report and
CI/CD documentation.

## Wallet hold stress evidence

`wallet-hold-stress-report.json` is the most recently saved output of the
15-round, 15-concurrent-holds-per-round MySQL integration stress test. Rerun
the test to produce a fresh report:

```sh
npx jest --runInBand src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts
```

The saved report is from 2026-12-13; this pass did not rerun the MySQL stress
test.

The checked-in report records 225 attempts: 15 holds succeeded and 210 returned
insufficient funds. It records no rejected transactions, lock-wait timeouts, or
negative balances; each round finished with EGP 400.00 available and EGP 600.00
held. These are results from that saved run, not a result of editing this file.

## Domain-only coverage (NFR-6)

`npm run test:coverage:domain` writes the current Jest summary to
`domain-coverage/coverage-summary.json`, which CI uploads as the
`domain-coverage` artifact. Its collection scope is the wallet service and
executable fraud rules/daily-total query; ledger-derived balances and hold
behavior are exercised through the wallet service. Controllers, notifications,
event-publishing code, and Prisma infrastructure are not in the collection scope.

The checked-in summary at
[`domain-coverage/coverage-summary.json`](./domain-coverage/coverage-summary.json)
records 291 of 336 domain lines covered (86.6%), above NFR-6's 70% line
target. As noted in `docs/pipeline.md`, the 70% target is currently reported
rather than enforced as a pipeline failure gate. The saved summary was reused,
not regenerated during this documentation pass.

`domain-coverage-baseline/` is a historical snapshot from an earlier collection
scope; do not cite it alone as the current CI run output.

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