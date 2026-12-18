# PayLink

PayLink is a bill-payment and wallet backend (NestJS, Prisma, MySQL, Redis).
Customers pay utility bills from a digital wallet, and every money movement is
recorded in a ledger and an audit log.

## Run with Docker

Prerequisites: Git and Docker with Docker Compose (Docker Desktop must show
"Engine running").

```bash
git clone https://github.com/PastM3lon/PayLink.git
cd PayLink && docker compose up --build
```

The first start takes a few minutes. It is ready when the log shows
`PayLink is running on port 3000`. No `.env` file is needed.

Check it works:

```bash
curl http://localhost:3000/health
# {"status":"ok"}
```

Stop: `docker compose down` (add `-v` to also delete the database volume).

No `.env` file is needed for Docker Compose. To change Compose defaults, copy
`.env.example` to `.env`.

For Prisma commands run on the host, copy `.env.example` to `.env` and start
the database first:

```powershell
Copy-Item .env.example .env
docker compose up -d db
npx prisma migrate status
npx prisma migrate deploy
npx prisma db seed
```

The Prisma config loads `.env` when present. Compose continues to supply
`DATABASE_URL` directly to its services.

Fee rules are read from the `fee.*` configuration settings, and promotions are
read from the Promotion table. Configuration updates apply to the next fee
calculation; promotion dates are inclusive in the configured system time zone.

## What starts

| Container | Role | Port |
|---|---|---|
| `app` | REST API | 3000 |
| `notifications-worker` | Sends SMS and retries failed ones | none |
| `db` | MySQL 8.4 | 3306 |
| `redis` | Queue between the API and the worker | 6379 |
| `electroco-mock` | ElectroCo REST/JSON mock | 4001 |
| `aquaco-mock` | AquaCo SOAP-style XML mock | 4002 |
| `topupnet-mock` | TopUpNet async REST/JSON mock | 4003 |
| `migrate`, `seed` | Run once: create tables and demo data, then exit | none |

The Unknown-payment retry runner and Reconciliation worker are not started by
the default Compose stack.

## Tests

The integration tests need a real MySQL and Redis:

```bash
docker compose up -d db redis
npm ci
npx prisma migrate deploy
npm test -- --runInBand
```

Always use `--runInBand`: the tests share one database, and running them in
parallel causes MySQL deadlocks that are not real failures.

## Run checks locally

Prerequisite: Node.js 24.

```bash
npm ci
npm run lint
npm run build
npm test
```

## Pipeline

`.github/workflows/ci.yml` runs lint, build, tests, coverage (uploaded as the
`domain-coverage` artifact), and a Docker build on every push, and deploys to a
self-hosted runner on `main` with a health check and rollback. See
`docs/pipeline.md`.

## Layout

- `src/` application code (NestJS modules)
- `prisma/` Prisma schema, migrations, and seed script
- `docs/` requirements, design, ADRs, evidence, and prompt log
- `.github/workflows/ci.yml` CI/CD pipeline

## Documentation

- Requirements: `docs/requirements.md`
- Design diagrams: `docs/design/`
- Architecture decisions: `docs/adr/`
- Quality analysis: `docs/architecture-quality-analysis.md`
- Pipeline: `docs/pipeline.md`
- Evidence: `docs/evidence/README.md`
- Prompt log (AI use): `docs/prompt-log.md`

## Troubleshooting

- **`500 Internal Server Error ... dockerDesktopLinuxEngine`**: Docker Desktop's
  engine is not running. Open Docker Desktop and wait for "Engine running". If it
  stays down, quit it, run `wsl --shutdown` in an administrator PowerShell, start
  it again, and restart the computer if needed.
- **A port (3000, 3306 or 6379) is already in use**: run `docker compose down`.
- **Tests fail with "write conflict or a deadlock"**: use `npm test -- --runInBand`.