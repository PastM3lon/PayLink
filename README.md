## Run with Docker

Prerequisite: Docker with Docker Compose.

```bash
docker compose up --build
```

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

## Run checks locally

Prerequisite: Node.js 24.

```bash
npm ci
npm run lint
npm run build
npm test
```

## Layout

- `src/` application code (NestJS modules)
- `prisma/` Prisma schema and `migrations/` (tables are added in Phase 2)
- `docs/` requirements, design, prompt log
- `.github/workflows/ci.yml` pipeline: install, lint, build, test on every push
