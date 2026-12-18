import {
  cairoBoundsOfFileDate,
  formatFileDate,
  isFileDateFinished,
  isReadyForReconciliation,
  parseFileDate,
} from './reconciliation-dates';

describe('reconciliation dates', () => {
  it('parses a real date to UTC midnight and refuses bad dates', () => {
    expect(parseFileDate('2026-12-10')?.toISOString()).toBe(
      '2026-12-10T00:00:00.000Z',
    );
    expect(parseFileDate('2026-02-30')).toBeNull();
    expect(parseFileDate('10/12/2026')).toBeNull();
    expect(parseFileDate('')).toBeNull();
  });

  it('formats a file date back to YYYY-MM-DD', () => {
    expect(formatFileDate(new Date('2026-12-10T00:00:00.000Z'))).toBe(
      '2026-12-10',
    );
  });

  it('AC-13: 23:50 Egypt time on 10 December belongs to 10 December', () => {
    const bounds = cairoBoundsOfFileDate(parseFileDate('2026-12-10') as Date);
    // 10 December is winter time in Egypt (UTC+2): 23:50 Cairo = 21:50 UTC.
    const paymentAt = new Date('2026-12-10T21:50:00Z');

    expect(paymentAt.getTime()).toBeGreaterThanOrEqual(bounds.startUtc.getTime());
    expect(paymentAt.getTime()).toBeLessThanOrEqual(bounds.endUtc.getTime());
    // 00:10 on 11 December Cairo time is the next day's file.
    expect(new Date('2026-12-10T22:10:00Z').getTime()).toBeGreaterThan(
      bounds.endUtc.getTime(),
    );
  });

  it('a day is finished only after it ends in Cairo, not in UTC', () => {
    const day = parseFileDate('2026-12-10') as Date;

    expect(isFileDateFinished(day, new Date('2026-12-10T21:00:00Z'))).toBe(false);
    expect(isFileDateFinished(day, new Date('2026-12-10T22:00:01Z'))).toBe(true);
  });

  it('waits for the grace period before the file is ready', () => {
    const day = parseFileDate('2026-12-10') as Date;

    expect(
      isReadyForReconciliation(day, new Date('2026-12-10T22:20:00Z'), 30),
    ).toBe(false);
    expect(
      isReadyForReconciliation(day, new Date('2026-12-10T22:31:00Z'), 30),
    ).toBe(true);
  });
});
