import { DateTime } from 'luxon';
import { cairoDayBounds, type CairoDayBounds } from '../../shared/time';

const CAIRO = 'Africa/Cairo';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Turns "2026-12-10" into the UTC-midnight Date stored in the DATE columns.
 * Returns null when the text is not a real calendar date.
 */
export function parseFileDate(text: string): Date | null {
  if (!DATE_PATTERN.test(text)) return null;
  const parsed = DateTime.fromISO(text, { zone: 'utc' });
  return parsed.isValid && parsed.toISODate() === text
    ? parsed.toJSDate()
    : null;
}

export function formatFileDate(fileDate: Date): string {
  return fileDate.toISOString().slice(0, 10);
}

/**
 * US-26 AC-13: date D is the Egypt calendar day the biller processed the
 * payment, so a payment at 23:50 on 10 December Egypt time belongs to the file
 * for 10 December even though it is already 11 December in UTC.
 */
export function cairoBoundsOfFileDate(fileDate: Date): CairoDayBounds {
  // Noon UTC is always inside the same Cairo calendar day (UTC+2 or UTC+3).
  return cairoDayBounds(new Date(`${formatFileDate(fileDate)}T12:00:00Z`));
}

/** True once the Cairo day of the file is over, so no more payments can join it. */
export function isFileDateFinished(fileDate: Date, now: Date): boolean {
  return cairoBoundsOfFileDate(fileDate).endUtc.getTime() < now.getTime();
}

/**
 * True once the day is over and `graceMinutes` have passed. The grace period
 * lets the last status queries of the day's Unknown payments finish before the
 * file can refund them.
 */
export function isReadyForReconciliation(
  fileDate: Date,
  now: Date,
  graceMinutes: number,
): boolean {
  const readyAt =
    cairoBoundsOfFileDate(fileDate).endUtc.getTime() + graceMinutes * 60_000;
  return readyAt < now.getTime();
}

export function cairoTodayIso(now: Date): string {
  return DateTime.fromJSDate(now, { zone: CAIRO }).toISODate() ?? '';
}
