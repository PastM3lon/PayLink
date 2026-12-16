# Monday-morning handoff: B, C, and D

## Section B

- The audit writer is `AuditLog.record(entry, tx?)`; continue using it rather
  than writing audit rows directly.
- Supply `ownerAccountId` explicitly for records whose owner cannot be derived
  from the account, wallet, payment, or top-up subject.
- Velocity rule audit entries identify the payer as owner and use the caller's
  transaction.

## Section C

- Account and wallet state changes record audit entries through the shared
  writer with the affected account as owner.
- The migration adds a nullable indexed `owner_account_id`; preserve owner
  attribution for system-written account history.
- Block and unblock audit behavior remains part of account-state service
  changes; do not bypass the public audit module.

## Section D

- `AuditLog` exports `record`, `listAll`, and `listForOwner` only. Keep it as
  the sole audit writer; no update/delete methods are exposed.
- Review `prisma/migrations/20261213213500_audit_owner_account/` before merge.
  Deployment succeeded on the configured MySQL database; the configured
  database user could not create a separate empty database for a clean-room
  migration run.
- Preserve the domain-only Jest `collectCoverageFrom` list in the CI coverage
  step. The fees and payment state-machine paths are placeholders until their
  domain modules exist.
- Configuration edits are ADMIN-only, validate supported values, audit old
  and new values, and invalidate cached settings after transaction commit.

## Status

The configured-database integration suites, unit tests, lint, build, and
TypeScript checks are the merge gates. This handoff is not a claim that
unfinished payment processing, fees, state-machine behavior, CI, or a 70%
domain-coverage target is complete.
