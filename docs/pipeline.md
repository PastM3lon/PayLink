# CI/CD pipeline description

Workflow file: `.github/workflows/ci.yml`. It runs on every push and on every
pull request.

## Job 1: `build-lint-test` (GitHub-hosted runner, about 2 minutes)

Services started next to the job: MySQL 8.4 and Redis 7, both with health
checks, so the integration tests run against real infrastructure.

| Step | What it does |
|---|---|
| Checkout, Set up Node.js 24 | Gets the code; installs Node with the npm cache |
| Install dependencies | `npm ci` (exact versions from the lock file) |
| Apply database migrations | `prisma migrate deploy` on the MySQL service |
| Lint | `npm run lint` |
| Build | `npm run build` (generates the Prisma client and compiles TypeScript) |
| Test | `npm test -- --runInBand`: unit and integration tests, one file at a time because they share one database |
| Coverage (domain logic) | `npm run test:coverage:domain` |
| Upload coverage report | Uploads `docs/evidence/domain-coverage` as the `domain-coverage` artifact (`if: always()`, 14-day retention) |
| Build Docker image | Builds the image to prove the Dockerfile works |

Note: the pipeline applies migrations but does not seed. Integration tests
create the configuration they need (a lesson from a real failure, see the
prompt log).

Jest collects coverage from `src/modules/accounts-wallet/wallet.service.ts`,
the four fraud rule files and `daily-total.query.ts`, `src/modules/fees/**/*.ts`,
`src/modules/payment-processing/**/*state-machine*.ts`, and
`src/modules/reconciliation/**/*.ts`. This is a selected domain-code scope,
not coverage of every domain module; for example, payment-flow orchestration
is not in the collection list. Jest writes
`docs/evidence/domain-coverage/coverage-summary.json` and enforces a 71% global
line threshold for this selected scope.

The workflow currently uploads `docs/evidence/domain-coverage-baseline`
instead of the generated `docs/evidence/domain-coverage` directory. The
checked-in summary at the generated path reports 86.6% lines (291/336) and
67.75% branches, but it predates the current collection scope and must not be
presented as coverage for the current scope. The baseline summary reports
86.74% lines (301/347) for an older scope. Use a fresh coverage run after
correcting the upload path before citing a current percentage.

## Job 2: `deploy` (self-hosted runner, only on `main`)

Runs only for a push to `main`, and only after job 1 is green. It runs on a
team machine that has Docker, because the stack is deployed locally.

1. Tag the running image as `paylink-app:previous` (for rollback; skipped on
   the first deploy).
2. `docker compose up -d --build` starts MySQL, Redis, the ElectroCo, AquaCo
   and TopUpNet mock billers, migrations, seed, the API and the notifications
   worker. The migrations and seed are one-shot services.
3. `Scripts/healthcheck.js` calls `GET /health` every 2 seconds for up to
   60 seconds.
4. If the health check fails, the **rollback** step re-tags
   `paylink-app:previous` as `latest` and restarts the API and the worker
   without rebuilding.

Manual rollback, from the project folder:

```bash
docker tag paylink-app:previous paylink-app:latest
docker compose up -d --no-build app notifications-worker
```

## Evidence

- The latest recorded main-branch run (18 December 2026) completed build,
  lint, tests, coverage, image build, deployment and the health check.
- Branch protection on `main`, changes through pull requests with a review.

## Known limitations

- Compose starts all three mock billers and configures the app to use them;
  integration tests exercise mock-backed biller flows. It does not start the
  Unknown-payment retry runner or a Reconciliation worker.

- The Compose stack does not start the ElectroCo, AquaCo or TopUpNet mock
  servers, the Unknown-payment retry worker, or a Reconciliation worker.
  Mock-server scripts exist, but a full mock-backed payment flow is not
  demonstrated by this Compose stack.
- Payment orchestration and the biller gateway adapter are implemented and
  wired. Fee strategies are implemented. Reconciliation currently has
  comparison/service logic and tests, but no database adapter, settlement-file
  intake/API, or queue worker.
- The 71% Jest line threshold is enforced for the selected coverage scope; it
  does not establish 70% coverage of all domain logic.
- The current workflow uploads the historical baseline directory rather than
  the generated coverage directory; see the scope and paths above.
- The successful deployment did not exercise the rollback path. Rollback
  restores the previous image but does not undo database migrations.
- Images are built but not pushed to a registry, so a rollback works only on
  the machine that still has the previous image.