/** Injection tokens, so tests (and later real providers) can swap them. */
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export const NOTIFICATION_SLEEP = Symbol('NOTIFICATION_SLEEP');
/** The Redis queue, or null when REDIS_URL is not set (in-process mode). */
export const NOTIFICATION_QUEUE = Symbol('NOTIFICATION_QUEUE');
/** The observer subscribed to payment events: in-process or queue-based. */
export const NOTIFICATION_OBSERVER = Symbol('NOTIFICATION_OBSERVER');
