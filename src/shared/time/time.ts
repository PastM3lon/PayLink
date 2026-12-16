import { DateTime } from 'luxon';

const CAIRO_TIME_ZONE = 'Africa/Cairo';

function toCairoDateTime(date: Date, field: string): DateTime {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new RangeError(`${field} must be a valid Date`);
  }

  const dateTime = DateTime.fromJSDate(date, { zone: CAIRO_TIME_ZONE });
  if (!dateTime.isValid) {
    throw new RangeError(`${field} must be a valid Date`);
  }
  return dateTime;
}

export interface CairoDayBounds {
  startUtc: Date;
  endUtc: Date;
}

export function cairoDayBounds(now: Date): CairoDayBounds {
  const cairoNow = toCairoDateTime(now, 'now');

  return {
    startUtc: cairoNow.startOf('day').toUTC().toJSDate(),
    endUtc: cairoNow.endOf('day').toUTC().toJSDate(),
  };
}

export function isOlderThan(date: Date, days: number, now: Date): boolean {
  if (!Number.isFinite(days) || days < 0) {
    throw new RangeError('days must be a non-negative finite number');
  }

  const timestamp = toCairoDateTime(date, 'date').toMillis();
  const threshold = toCairoDateTime(now, 'now')
    .minus({ days })
    .toMillis();

  return timestamp < threshold;
}

export function isAtLeastDaysOld(
  date: Date,
  days: number,
  now: Date,
): boolean {
  if (!Number.isFinite(days) || days < 0) {
    throw new RangeError('days must be a non-negative finite number');
  }

  const timestamp = toCairoDateTime(date, 'date').toMillis();
  const threshold = toCairoDateTime(now, 'now')
    .minus({ days })
    .toMillis();

  return timestamp <= threshold;
}
