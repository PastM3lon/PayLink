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

Fee rules and promotions are stored in [`config/fees.json`](./config/fees.json).
Edit that file and restart the app (or the Compose service) for changes to load.
For another file location, set `PAYLINK_FEE_CONFIG_PATH`.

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
