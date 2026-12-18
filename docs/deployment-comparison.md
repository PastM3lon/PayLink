# Deployment comparison: local, virtual machine, managed containers

Date: 2026-12-18. The local demo Compose stack has seven long-running
containers: the API, notifications worker, MySQL, Redis, and three biller
mocks. `migrate` and `seed` are one-shot services. The cloud comparison below
uses the production topology (API, worker, database, and Redis); production
biller endpoints are external services, not mock containers.

**How the cloud prices were obtained.** On-demand, Linux, US East (N. Virginia), before tax,
730 hours per month. They come from public pricing pages and third-party guides read in
December 2026, not from a quote. Prices differ by region (for example a `t3.large` is about
10 % dearer in Ireland), and the nearest regions to Egypt were not priced here. Check
https://calculator.aws before relying on a number. "Estimate" below means our own arithmetic
on the unit prices listed in the sources.

| | **A. Local** (what we run now) | **B. Virtual machine** (AWS EC2) | **C. Managed containers** (ECS Fargate + RDS + ElastiCache) |
|---|---|---|---|
| What runs where | `docker compose` on a team laptop, deployed by a self-hosted runner; includes the three mock billers | The same demo Compose stack on one `t3.large` (2 vCPU, 8 GiB), including MySQL, Redis and the mock billers | API (2 tasks) and worker (1 task) on Fargate; MySQL on RDS; Redis on ElastiCache; billers are external |
| **Cost per month** | No cloud bill. The laptop and its electricity | About **$61** for a `t3.large` (about $30 for a `t3.medium`), plus disk and data transfer | About **$116** (estimate): Fargate about $45, RDS about $59, Redis about $12, plus a load balancer, logs and data transfer (not priced) |
| **Scaling** | One machine only. Cannot be reached from outside the network. The 100 payments per second target was not measured | Vertical: resize the VM. More API copies need a load balancer, and MySQL on the same machine becomes the limit | Horizontal: add API tasks or worker tasks (the queue lets workers scale on their own). Database scales up, or with read replicas |
| **Availability** | Down when the laptop sleeps, is off or loses the network | One machine and one zone: a failure takes everything down, including the database | RDS can run a standby in a second zone with automatic failover (priced above); several tasks survive one failing |
| **Rollback** | Our `docker tag` rollback of the API and worker | The same script, over SSH | Built into the service (a failed deployment can roll back automatically) |
| **Main risks** | Single point of failure, no backups, no public access, security of a personal machine | Patching the operating system, manual backups of MySQL, open ports to manage; burstable CPU: sustained load above the baseline is billed extra | More to learn (networking, roles, secrets); paying about the same when idle; services tied to one provider |
| **Fit for money** | Demo and development only | Acceptable for a pilot with backups | The best fit, because wallet balances need durable storage and failover |

## Reading the numbers

- A `t3.large` has a CPU baseline of 30 % per vCPU. Above it, credits are charged at about
  $0.05 per vCPU-hour, so a sustained load test costs more than the list price.
- Fargate is billed per second: $0.04048 per vCPU-hour and $0.004445 per GB-hour. Sizing
  behind the estimate: two API tasks of 0.5 vCPU and 1 GB, one worker task of 0.25 vCPU and
  0.5 GB, which is about $0.062 per hour.
- RDS: a `db.t4g.small` with 50 GB and a standby is quoted at $58.95 a month. Redis: a
  `cache.t4g.micro` is $0.0160 per hour for Redis OSS (about $11.68 a month).
- AWS gives 100 GB of outbound data per month free, then $0.09 per GB.

## Recommendation

Keep **A** for the demonstration, because it is free and the pipeline already deploys to it.
For anything with real customers, use **C**: the architecture was built for it (a stateless
API, a queue, a separate worker), and it is the only option where the database has failover.
**B** is the cheapest way to get a public deployment with the same compose file, but it keeps
the single point of failure, so it fits a pilot and not production.

## Sources

- AWS Fargate pricing: https://aws.amazon.com/fargate/pricing/ (per-second rates for US East)
- EC2 prices: https://www.cloudzero.com/blog/ec2-pricing and https://calculator.holori.com/aws/ec2/t3.medium (third-party)
- RDS and data transfer: https://www.dreamhost.com/guides/mysql-vps/rds-bill-vs-mysql-server/ (third-party, AWS price file read 19 Oct 2026)
- ElastiCache: https://upstash.com/blog/aws-elasticache-pricing-explained-2026-full-cost-breakdown (third-party)
- Burstable CPU credits: https://www.apptio.com/?p=7103 (third-party)
