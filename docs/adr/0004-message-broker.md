# ADR-004: Message broker for Notifications

- **Status:** Accepted and implemented
- **Date:** 2026-12-17
- **Decision owner:** Member D (architecture)

## Context

The first version of Notifications sent the SMS inside the API process and
waited between retries (1, 5 and 15 minutes) with a timer. Two problems:
(1) if the API restarts during a retry, the pending message is lost;
(2) retries consume memory and timers in the process that serves payments.
The brief asks to evolve Notifications through a broker or event bus, running
in docker compose. The retry rule needs delays that come from configuration.

## Options considered

| # | Option | For | Against |
|---|---|---|---|
| 1 | **Keep the in-process event emitter** | Already works, no new component | Not durable; not a broker, so it does not meet the requirement |
| 2 | **RabbitMQ** | A full broker with routing and acknowledgements; strong for many consumers | Delayed retries need extra work (TTL queues with dead-letter exchanges, or a plugin); a new protocol and client to learn in a few days |
| 3 | **Redis + BullMQ** | Delayed retries with a custom delay per attempt are built in; jobs are stored in Redis and survive restarts (append-only file enabled); a job id removes duplicates; one small container | Redis is not a full broker; fewer routing features; a single Redis is a single point of failure |

## Decision

Option 3.

- The API's observer adds one job per event (`PaymentCompleted-<paymentId>`).
  The job carries the retry delays read from configuration
  (`notification.retry_delays_minutes`, `notification.retry_count`).
- The `notifications-worker` container runs one delivery attempt per job run.
  When an attempt fails it throws, and BullMQ runs it again after the next
  configured delay. After the last attempt the notification is marked
  `UNDELIVERED` and the job finishes.
- Without `REDIS_URL` the system falls back to the simple in-process delivery,
  which keeps small setups and older tests working.

## Consequences

- Good: verified by tests against a real Redis: SMS provider down gives 4
  attempts and `UNDELIVERED`; an event published while the worker is down is
  delivered when the worker starts; the same event published twice gives one
  notification.
- Good: the API never waits for the SMS provider.
- Delivery is **at least once**. If the worker dies after the SMS was sent but
  before the attempt was recorded, the job runs again and the customer may get
  the SMS twice. A real SMS provider with idempotency keys would remove this.
- The notification row is created before the job data is updated with its id.
  A crash between the two steps could create a second row for the same event.
- The job id removes duplicates only while the job is kept (one day after
  completion). Redis append-only persistence flushes about once a second, so a
  Redis crash can lose the last second of jobs.
- Tests of the broker need a running Redis (`docker compose up -d redis`);
  CI starts one as a service container.
- Revisit if: more consumers need the same events (routing, fan-out), or
  stronger delivery guarantees are required. RabbitMQ would then be the next
  step; only the producer and the worker starter (`src/modules/notifications/broker/`)
  would change.
