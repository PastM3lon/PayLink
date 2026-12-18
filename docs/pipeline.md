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
| Upload coverage report | Saves the coverage summary as the `domain-coverage` artifact |
| Build Docker image | Builds the image to prove the Dockerfile works |

Note: the pipeline applies migrations but does not seed. Integration tests
create the configuration they need (a lesson from a real failure, see the
prompt log).

## Job 2: `deploy` (self-hosted runner, only on `main`)

Runs only for a push to `main`, and only after job 1 is green. It runs on a
team machine that has Docker, because the stack is deployed locally.

1. Tag the running image as `paylink-app:previous` (for rollback; skipped on
   the first deploy).
2. `docker compose up -d --build` starts the full stack: MySQL, Redis,
   migrations, seed, the API and the notifications worker.
3. `Scripts/healthcheck.js` calls `GET /health` every 2 seconds for up to
   60 seconds.
4. If the health check fails, the **rollback** step re-tags
   `paylink-app:previous` as `latest` and restarts the API and the worker
   without rebuilding.

Manual rollback, from the project folder:

```
docker tag paylink-app:previous paylink-app:latest
docker compose up -d --no-build app notifications-worker
```

## Evidence

- Coverage baseline: 86.74 % of lines on the collected domain files
  (target 70 %), reported on every run as an artifact.
- Branch protection on `main`, changes through pull requests with a review.

## Known limitations

- The deploy job needs a registered self-hosted runner. At the time of writing
  no runner is registered (the repository owner is arranging it), so the job
  waits in the queue and has not run yet. The rollback was not exercised either.
- The 70 % coverage target is reported, not enforced: the pipeline does not
  fail below it yet.
- Rollback restores the previous image but does not undo database migrations.
- Images are built but not pushed to a registry, so a rollback works only on
  the machine that still has the previous image.
