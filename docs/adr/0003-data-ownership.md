# ADR-003: Who owns which data

- **Status:** Accepted (table-to-module mapping to be confirmed by each module owner)
- **Date:** 2026-12-17
- **Decision owner:** Member D (architecture)

## Context

All modules live in one MySQL database with 22 tables (schema and migrations
in `prisma/`). Without a rule, any module could write to any table, which
breaks the idea of modules and makes it impossible to change one module
safely. For money, writes must be controlled: balances are always the sum of
ledger entries and are never overwritten (FR-5).

## Options considered

| # | Option | For | Against |
|---|---|---|---|
| 1 | **One database, every table has one owning module (by rule)** | Keeps transactions across modules possible; simple to run; matches the monolith | The rule is enforced by code review and structure, not by the database |
| 2 | **One database per module** | Real isolation | A payment would need distributed transactions; heavy for this team and time |
| 3 | **One database, any module reads and writes any table** | Fastest to code | Hidden coupling; one module's change breaks another; no clear place for rules like "never overwrite a balance" |

## Decision

Option 1. A table is written only by its owning module. Other modules use the
owner's public interface (service methods exported from its `index.ts`), not
its tables.

| Module | Owns these tables |
|---|---|
| Accounts and Wallet | `account`, `wallet`, `ledger_entry`, `hold`, `top_up` |
| Biller Catalog | `biller`, `biller_service` |
| Fees and Commissions | `promotion` (configured values live in `configuration_setting`) |
| Payment Processing | `inquiry`, `payment`, `payment_transition`, `idempotency_record` |
| Biller Integration | `biller_callback`, `biller_event`, `biller_response_log` |
| Notifications | `notification`, `notification_attempt` |
| Reconciliation | `settlement_file`, `settlement_line`, `reconciliation_difference` |
| Cross-cutting: Audit log | `audit_record` |
| Cross-cutting: Configuration store | `configuration_setting` |

The one allowed cross-module write is the audit record, written by the audit
log inside the caller's transaction so that it commits or rolls back with the
money movement.

Two notes on the table. First, the assignment of `promotion` and `inquiry` was
proposed by the architecture owner and has not been confirmed by the other
module owners. Second, Biller Integration owns `biller_callback`, `biller_event`
and `biller_response_log`, but no code writes them yet: callbacks are not
received and biller calls are not logged. The tables are reserved for that
module.

## Consequences

- Good: a module can change its tables without searching the whole code base.
- Good: the ledger rule (balances are sums of entries) has exactly one place to
  live: Accounts and Wallet.
- Compromise: foreign keys cross module boundaries (for example
  `notification.paymentId` references `payment`). This keeps data consistent but
  means the database is not fully decoupled.
- Compromise: nothing stops a developer from writing to a foreign table except
  review. Pull-request review is therefore part of this decision.
- The Notifications worker reads and writes only `notification` and
  `notification_attempt`; it does not touch payments or wallets.
