import { DateTime } from 'luxon';
import { cairoDayBounds, isAtLeastDaysOld, isOlderThan } from './index';

describe('shared Cairo time helpers', () => {
  it('returns the exact UTC bounds for a normal Cairo day', () => {
    const now = new Date('2026-01-15T12:00:00.000Z');

    expect(cairoDayBounds(now)).toEqual({
      startUtc: new Date('2026-01-14T22:00:00.000Z'),
      endUtc: new Date('2026-01-15T21:59:59.999Z'),
    });
  });

  it('uses the 23-hour Africa/Cairo calendar day when daylight saving starts', () => {
    const bounds = cairoDayBounds(new Date('2026-04-23T23:30:00.000Z'));

    expect(bounds.startUtc.toISOString()).toBe('2026-04-23T22:00:00.000Z');
    expect(
      bounds.endUtc.getTime() - bounds.startUtc.getTime() + 1,
    ).toBe(23 * 60 * 60 * 1000);
  });

  it('assigns the 23:59 and 00:00 Cairo boundaries to adjacent calendar days', () => {
    const justBeforeMidnight = DateTime.fromISO('2026-01-15T23:59:00', {
      zone: 'Africa/Cairo',
    }).toJSDate();
    const atMidnight = DateTime.fromISO('2026-01-16T00:00:00', {
      zone: 'Africa/Cairo',
    }).toJSDate();

    expect(cairoDayBounds(justBeforeMidnight).startUtc).toEqual(
      new Date('2026-01-14T22:00:00.000Z'),
    );
    expect(cairoDayBounds(atMidnight).startUtc).toEqual(
      new Date('2026-01-15T22:00:00.000Z'),
    );
  });

  it('compares age by timestamp at the Cairo calendar-day threshold', () => {
    const now = new Date('2026-01-16T22:00:00.000Z');
    const threshold = DateTime.fromISO('2026-01-16T00:00:00', {
      zone: 'Africa/Cairo',
    }).toJSDate();

    expect(isOlderThan(threshold, 1, now)).toBe(false);
    expect(isOlderThan(new Date(threshold.getTime() - 1), 1, now)).toBe(true);
  });

  it('treats the exact configured day boundary as eligible', () => {
    const now = new Date('2026-01-16T22:00:00.000Z');
    const threshold = DateTime.fromJSDate(now, {
      zone: 'Africa/Cairo',
    })
      .minus({ days: 7 })
      .toUTC()
      .toJSDate();

    expect(isAtLeastDaysOld(threshold, 7, now)).toBe(true);
    expect(isAtLeastDaysOld(new Date(threshold.getTime() + 1), 7, now)).toBe(
      false,
    );
  });
});
