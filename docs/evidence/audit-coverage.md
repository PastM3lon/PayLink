# Audit coverage evidence (NFR-5)

This is a test-coverage map, not a claim that the tests were run in this
change.

## Append-only behavior

- `src/modules/audit/audit-log.spec.ts` verifies the `AuditLog` public API has
  `record`, `listAll`, and `listForOwner`, and exposes no update/delete method.
- Producers write through `AuditLog.record`, passing the caller's transaction
  so audit entries commit or roll back with the associated action.
- This establishes append-only behavior at the **application API boundary**.
  It is not database-level immutability: there is no database trigger or
  privilege boundary preventing direct SQL/Prisma mutation.

## Owner scoping

- `src/modules/audit/audit-log.spec.ts` covers owner resolution for account and
  wallet subjects, plus an explicitly supplied owner.
- `src/modules/audit/audit.int.spec.ts` verifies an account sees only its own
  account audit record while support can see records across owners.
- Payment and top-up owner resolution is implemented in `src/modules/audit/audit-log.ts`.

## Audited action coverage

The NFR-5 metric is money movements only; account administration and other
non-movement audit records are not counted. For implemented wallet paths, the
evidence covers:

| Money movement | Evidence |
| --- | --- |
| Wallet credit, hold placement/retry, and confirmation with fee income and optional commission | `src/modules/accounts-wallet/wallet.service.int.spec.ts`; `wallet.hold-lifecycle.int.spec.ts` |
| Hold release, including rollback of the ledger and audit writes | `src/modules/accounts-wallet/wallet.hold-lifecycle.int.spec.ts` |
| Card top-up audit and idempotent replay; agent-cash ledger behavior | `src/modules/accounts-wallet/wallet.top-up.int.spec.ts` |

These tests verify audit records alongside the corresponding ledger changes,
including transaction rollback and duplicate-request cases. `account-state`
block/unblock, velocity blocks, and configuration changes are separately
audited, but are outside the NFR-5 money-movement metric. Payment orchestration
and a biller gateway adapter now exist; this map still does not establish
end-to-end audit coverage for every payment outcome or refund. The top-up
suite's explicit audit assertion is for card top-ups; its agent-cash case
verifies ledger/accounting behavior.

The wallet hold stress report in this evidence directory is from 2026-12-18
(started at 2026-12-18T19:57:29Z).
Rerun it against live local MySQL with `--runInBand` before citing its results
in the final report; see [README.md](./README.md) for the exact PowerShell
commands.

Run the mapped audit-related tests serially against the configured MySQL
database with:

```sh
npx jest --runInBand src/modules/audit src/modules/accounts-wallet/account-state.service.spec.ts src/modules/accounts-wallet/account-state.int.spec.ts src/modules/accounts-wallet/wallet.service.int.spec.ts src/modules/accounts-wallet/wallet.hold-lifecycle.int.spec.ts src/modules/accounts-wallet/wallet.top-up.int.spec.ts src/modules/configuration/configuration.admin.spec.ts src/modules/configuration/configuration.admin.int.spec.ts src/modules/fraud/fraud.int.spec.ts
```
