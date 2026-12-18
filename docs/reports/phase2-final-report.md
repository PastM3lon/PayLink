# PayLink Phase 2 Final Report

**Project:** PayLink (bill-payment and wallet backend)  
**Repository:** `PastM3lon/PayLink` (local workspace: `C:\Users\omara\Vs Projects\PayLink`)  
**Date:** 2026-12-18  
**Scope:** Phase 2 final submission report (max 15 pages). Grounded in repository evidence; unmeasured targets are labeled explicitly.

## 1. Architecture overview

### 1.1 System context and goals
PayLink is a NestJS/TypeScript backend (Prisma + MySQL, Redis/BullMQ) for wallet-funded utility payments. The architecture prioritizes money correctness (NFR-1: no double charges, no negative balances), idempotent/race-safe operations, auditable money movement, and isolation of side effects from the payment path.

### 1.2 Style and runtime shape (ADR-001)
Selected style: **modular monolith + separate worker for asynchronous modules** (`docs/adr/0001-architecture-style.md`).

- **Modular monolith (one NestJS app):** Accounts & Wallet, Biller Catalog, Payment Processing, Biller Integration, Fees & Commissions, Fraud Checks, plus Configuration/Audit cross-cutting services.
- **Separate worker:** Notifications delivery/retries run in `notifications-worker`, fed by Redis/BullMQ. The API enqueues; it does not wait for SMS delivery.
- **Planned/partial:** Reconciliation is intended to follow the same worker/event pattern. Repo evidence shows comparison/service logic and tests (`src/modules/reconciliation/`), but not a complete queue-consumer/upload event-driven flow.
- **Runtime (docker-compose):** seven long-running services: `app` (REST API,
  :3000), `notifications-worker`, `db` (MySQL 8.4), `redis` (Redis 7), and the
  ElectroCo, AquaCo, and TopUpNet mock billers. `migrate` and `seed` are
  one-shot services. The Unknown-payment retry runner and Reconciliation worker
  are not started by Compose.

### 1.3 Module boundaries and communication (ADR-002)
- **Money path (synchronous, transactional):** Payment Processing coordinates fraud checks, wallet hold/confirm/release, and biller calls through a `BillerGateway` interface. Money movements are recorded as ledger entries and audited in the same DB transaction boundary (`AuditLog.record(entry, tx?)`), supporting NFR-5 (“no money movement without audit record”).
- **Side effects (Observer/events):** Payment Processing publishes `PaymentCompleted`, `PaymentFailed`, or `PaymentRejected` via `src/shared/payment-event-publisher.ts`. Observers are non-blocking and isolated from payments. `Unknown` outcomes do not publish a customer notification event until resolved.
- **Async durability (broker):** Notification observer enqueues a BullMQ job in Redis (`REDIS_URL`); worker performs delivery attempts. Without Redis, an in-process fallback exists for small/local setups.
- **Biller integration:** Provider protocols are isolated behind adapters (ElectroCo REST/JSON, AquaCo SOAP-style XML, TopUpNet async REST/JSON callback) selected by factory; Payment Processing depends on the stable gateway/adapter contract.

### 1.4 Data ownership (ADR-003)
One MySQL database, 22 Prisma models / 3 migrations, with table ownership by module convention (review-enforced):

| Module | Tables |
|---|---|
| Accounts & Wallet | `account`, `wallet`, `ledger_entry`, `hold`, `top_up` |
| Biller Catalog | `biller`, `biller_service` |
| Fees/Config | `promotion` (+ `configuration_setting`) |
| Payment Processing | `inquiry`, `payment`, `payment_transition`, `idempotency_record` |
| Biller Integration | `biller_callback`, `biller_event`, `biller_response_log` |
| Notifications | `notification`, `notification_attempt` |
| Reconciliation | `settlement_file`, `settlement_line`, `reconciliation_difference` |
| Cross-cutting | `audit_record`, `configuration_setting` |

Allowed cross-module write: audit records written by the audit log inside the caller’s transaction. Foreign keys cross module boundaries for consistency (a documented compromise).

### 1.5 Key design artifacts
- ADRs: `docs/adr/0001-architecture-style.md` - `docs/adr/0004-message-broker.md`
- Diagrams: `docs/design/architecture_design.puml`, `class_diagram.puml`, `ER_diagram.puml`, `payment_state_diagram.puml`, `pay_a_bil_sequence_diagram.puml`, `refund_sequence_diagram.puml`, `use_case_diagram.puml`
- Quality/risk analysis: `docs/architecture-quality-analysis.md`

## 2. Pattern catalogue

Evidence is mapped in `docs/pattern-catalogue.md` and per-pattern notes. “Implemented” means code is present in this checkout (not a claim that every optional deployment path is complete).

| Required pattern | Owner | Implementation (evidence) | Why used | Trade-off / note |
|---|---|---|---|---|
| Chain of Responsibility | A | `src/modules/fraud/fraud-chain.ts`, `src/modules/fraud/fraud.module.ts`, `src/modules/fraud/rules/*` (blocked-account, amount-range, daily-limit, velocity); note: `docs/fraud-chain.md` | Ordered fraud rules, same tx, stop on first failure; keeps rules composable/testable. | Original stub was fail-open. Daily totals use Cairo bounds and Decimal; rule order/tx propagation covered by tests. |
| State | B | `src/modules/payment-processing/payment-state-machine.ts` (+ `payment-state-machine.spec.ts`); note: `docs/patterns/state-pattern-note.md` | Explicit payment lifecycle (US-11); invalid actions refused without mutation. | Pure machine (no DB/wallet side effects). Spec covers 8 states x 7 actions = 56 combinations (9 allowed, 47 refused). |
| Strategy | B | `src/modules/fees/fee-strategy.ts`, `fee-calculator.ts`, `configuration-fee-configuration.ts`; note: `docs/patterns/strategy-pattern-note.md` | Fee formulas vary (fixed/percentage/tiered) with Decimal half-up rounding and inclusive Africa/Cairo promo dates. | Initial values were hard-coded/module-wired; moved to config/DB-managed config (US-24). Strategy selection is a small closed switch. |
| Adapter | C | `src/modules/biller-integration/biller-adapter.interface.ts`, `electroco.adapter.ts`, `aquaco.adapter.ts`, `topupnet.adapter.ts`, `biller-adapter.factory.ts`, `biller-integration.service.ts`; catalogue: `docs/pattern-catalogue.md` | Normalizes provider-specific protocols behind one interface; isolates ElectroCo/AquaCo/TopUpNet differences. | New protocol may require enum/migration; “adapter-only” holds when existing protocol/config model fits. |
| Observer | D | `src/shared/payment-event-publisher.ts`, `src/shared/payment-events.ts`; observers in `src/modules/notifications/*`; note: `docs/patterns/observer-pattern-note.md` | Decouples payment completion/failure from notifications; SMS failures must not break payments (hard case #5). | In-memory publish can lose events on crash (dual-write risk); at-least-once delivery can duplicate SMS in rare crashes. Redis queue mitigates durability. |

**Supporting (not counted as the 5th):** Factory (`BillerAdapterFactory`) supports Adapter selection. Command pattern is not evidenced as an implemented required pattern in the catalogue.

## 3. Test and coverage results

### 3.1 Test inventory (repository evidence)
- Jest configured in `package.json` (`npm test`, `npm run test:coverage:domain`, `--runInBand` for DB-shared integration tests).
- **73 `*.spec.ts` files total** (including **21 `*.int.spec.ts`** integration tests) under `src/`.
- Integration tests require MySQL (`DATABASE_URL`) and Redis for broker tests; run serially (`--runInBand`).

### 3.2 Hard-case / key scenario evidence

| Case | Evidence (test/code) | Status (repo evidence) |
|---|---|---|
| #1 Duplicate/idempotent request | Payment/top-up idempotency handling (`src/modules/payment-processing/payment-flow.spec.ts`, accounts-wallet top-up idempotency tests) | Implemented/tested in unit+flow specs (named by idempotency behavior). |
| #2 ElectroCo timeout -> `Unknown`, hold kept | `src/modules/biller-integration/biller-hardcases-2-3.int.spec.ts` | Named integration test present. |
| #3 AquaCo refusal -> `Failed`/`Refunded`, full hold released | `src/modules/biller-integration/biller-hardcases-2-3.int.spec.ts` | Named integration test present. |
| #4 Concurrent holds, no overdraft | `src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts`, `docs/evidence/wallet-hold-stress-report.json` | Named stress test + JSON evidence present. |
| #5 SMS provider down | `src/modules/notifications/notifications.module.spec.ts`, `notifications.int.spec.ts`, `notification.service.spec.ts`, `broker/notification-broker.int.spec.ts` | Named tests present (in-process and Redis broker paths). |
| #6 TopUpNet duplicate callback | `src/modules/biller-integration/topupnet-hardcase6.int.spec.ts` | Named integration test present. |
| #7 Reconciliation mismatch (file paid, PayLink failed) | `src/modules/reconciliation/settlement-comparison.spec.ts`, `reconciliation.service.spec.ts` | Named tests present. |
| #8 New biller with adapter/config only | `src/modules/biller-integration/hardcase8-new-biller.spec.ts` | Named test present. |

### 3.3 Recorded execution evidence
- **Domain coverage (configured scope, recorded):** `docs/evidence/domain-coverage/coverage-summary.json` reports **86.6% lines (291/336)**, 83.6% statements (306/366), 97.72% functions (43/44), 67.75% branches (248/366). Scope is limited to `wallet.service.ts`, fraud rules + `daily-total.query.ts`, `src/modules/fees/**/*.ts`, payment `*state-machine*.ts`, and `src/modules/reconciliation/**/*.ts` (Jest config). Jest global line threshold is 71% for this scope.
- **Coverage caveat:** `docs/evidence/README.md` notes this summary predates the current collection scope and CI currently uploads `docs/evidence/domain-coverage-baseline` (older scope: 86.74% lines, 301/347). Treat percentages as recorded evidence, not a fresh current-scope run unless rerun.
- **Wallet hold stress (historical; rerun before citation):** `docs/evidence/wallet-hold-stress-report.json` (2026-12-18T19:57:29Z, MySQL, 15 rounds x 15 concurrent 600 EGP holds on 1000 EGP balance): 225 attempts, 15 winners, 210 insufficient funds, 0 rejected transactions, 0 lock-wait timeouts, 0 negative balances; each round ended available 400.00 / held 600.00. Rerun against live local MySQL before citing these figures: `npx jest --runInBand src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts`, then `git diff --check`.
- **Not measured:** NFR-2 load target (100 payments/sec for 1 minute) is not measured in repo evidence; `docs/architecture-quality-analysis.md` documents the constraint/risk but does not claim pass.

## 4. Pipeline description

**Source:** `.github/workflows/ci.yml`, `docs/pipeline.md`.

### 4.1 CI (`build-lint-test`, GitHub-hosted, push + PR)
Services: MySQL 8.4 and Redis 7 (health-checked). Env: `DATABASE_URL` for MySQL service.

Steps: checkout -> Node 24 setup (npm cache) -> `npm ci` -> `npx prisma migrate deploy` -> `npm run lint` -> `npm run build` (Prisma generate + TS build) -> `npm test -- --runInBand` -> `npm run test:coverage:domain` -> upload coverage artifact (`domain-coverage`, path currently `docs/evidence/domain-coverage-baseline`) -> `docker build -t paylink:${{ github.sha }}`.

### 4.2 CD (`deploy`, self-hosted, main push only, after CI green)
Runs on a team machine with Docker.

Steps: checkout -> tag running `paylink-app:latest` as `paylink-app:previous` (first deploy tolerated) -> `docker compose up -d --build` (MySQL, Redis, three biller mocks, migrate, seed, app, worker) -> `node Scripts/healthcheck.js` (`GET /health` every 2s, up to 60s) -> on failure rollback by retagging previous and restarting `app notifications-worker` without rebuild. The Unknown-payment retry runner and Reconciliation worker are not included in the Compose deployment.

Rollback limitation: DB migrations are not rolled back.

### 4.3 Operational notes
- No seed step in CI; integration tests create needed config.
- Domain coverage artifact path is misaligned with generated output (documented in pipeline/evidence notes).
- Manual rollback command is documented in `docs/pipeline.md`.

## 5. Lessons about AI (with prompt-log numbers)

**Source:** `docs/prompt-log.md` (HTML table). Counted from the log: **28 dated rows**, **35 verdict entries** = **26 Accepted, 8 Fixed, 1 Rejected**. Authors (dated rows): Omar AbdulAziz 18, Gamal Emad 6, Menna Usama 2, Not provided 1, PayLink Phase 2: Member C 1. Stages (dated rows): Requirements 7, Design 12, Prism Schema 5, Architecture (broker) 1, Documentation (ADRs) 1, Fees configuration/module move/pattern catalogue 1, US-14/US-13/ElectroCo v2 session 1.

### 5.1 Where AI helped
- **Requirements acceleration (7 rows):** AI produced FR/NFR forms and drafted US-01..US-08 with hard-case/business-rule mapping; follow-ups fixed ambiguities (duplicate-email rule, 7-day verification, no top-up limit, idempotency key required, inquiry timeout/biller constraints). This reduced blank-page time and surfaced gaps early.
- **Design/architecture drafting (12 design + 2 architecture/doc rows):** AI helped generate PlantUML/class/state/sequence drafts, ADR drafts, and broker comparison. The Redis+BullMQ decision was accepted after an explicit comparison (delayed retries, restart durability, simpler local ops than RabbitMQ for project constraints).
- **Implementation scaffolding:** Constrained prompts produced useful implementations: State (8 states x 7 actions, pure machine; 59 targeted tests reported passing in the pattern note), Strategy (Decimal half-up, no floats, config interface), Observer (subscribe/publish, non-blocking, failing observer isolation).
- **Documentation support:** AI assisted in consolidating pattern notes, ADRs, and evidence maps for traceability.

### 5.2 Where AI failed or needed correction
- **Ambiguity/overlap error (1 Rejected):** A requirements fix was rejected because new acceptance criteria overlapped future functional requirements. Lesson: local prompt satisfaction can break global spec consistency; human review against the full requirements is required.
- **Incorrect/unsafe assumptions fixed (8 Fixed):** Examples include fixing newly introduced ambiguities, correcting ADR-003 table-count claim after schema check, and moving fee values from hard-coded/module wiring into config/DB-managed settings after the critique “did u hard code the values of our fees?”. Lesson: AI drafts often hide coupling or stale assumptions.
- **Technical/environment mismatch:** State-pattern work hit a stale Prisma client/type diagnostic (`PaymentState` not exported) resolved by regenerating/restarting TS server, not redesign. Lesson: AI diagnosis must be validated against tooling state.
- **Design-risk omissions (Observer):** The observer answer met immediate tests but had real risks: in-memory event loss, log-only failure handling, no backpressure. Critique led to ADR-004 (Redis queue). Lesson: passing unit tests is insufficient for reliability claims.
- **Evidence hygiene drift:** Some notes are summary-only (no pre-Adapter prompt/snippet; some “before” code illustrative). Coverage artifact path/scope drift was documented. Lesson: AI-assisted speed can outpace evidence bookkeeping.

### 5.3 Net lesson
AI was most effective when prompts were constrained by repo artifacts (requirements, diagrams, schema, tests) and outputs were verified by tests/review. The log shows strong acceptance (26/35) but also real correction work (8/35 fixed, 1/35 rejected): AI is a productivity multiplier, not an authority. Money-path and reliability claims still require executable evidence (tests, stress runs, CI logs) and explicit caveat labeling.