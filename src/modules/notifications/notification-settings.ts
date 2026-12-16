import { CONFIGURATION_KEYS } from '../configuration/configuration.keys';
import type { NotificationSettings } from './notification.types';

/** The only part of ConfigurationService that this module needs. */
export interface NotificationConfigReader {
  get(key: string): Promise<string>;
}

const MS_PER_MINUTE = 60_000;

/**
 * Reads the retry rules from configuration (never hard-coded):
 * - notification.retry_delays_minutes, for example [1,5,15]
 * - notification.retry_count, how many of those delays are used
 */
export async function loadNotificationSettings(
  config: NotificationConfigReader,
): Promise<NotificationSettings> {
  const [rawDelays, rawCount] = await Promise.all([
    config.get(CONFIGURATION_KEYS.notification.retryDelaysMinutes),
    config.get(CONFIGURATION_KEYS.notification.retryCount),
  ]);

  let minutes: unknown;
  try {
    minutes = JSON.parse(rawDelays);
  } catch {
    throw new Error('notification.retry_delays_minutes must be a JSON array');
  }
  if (
    !Array.isArray(minutes) ||
    !minutes.every((m) => typeof m === 'number' && Number.isFinite(m) && m >= 0)
  ) {
    throw new Error(
      'notification.retry_delays_minutes must be an array of non-negative numbers',
    );
  }

  const retryCount = Number(rawCount);
  if (!Number.isInteger(retryCount) || retryCount < 0) {
    throw new Error('notification.retry_count must be a non-negative integer');
  }

  return {
    retryDelaysMs: (minutes as number[])
      .slice(0, retryCount)
      .map((m) => Math.round(m * MS_PER_MINUTE)),
  };
}
