import { loadNotificationSettings } from './notification-settings';

const configWith = (values: Record<string, string>) => ({
  get: (key: string) => Promise.resolve(values[key]),
});

describe('loadNotificationSettings', () => {
  it('turns the configured minutes into milliseconds', async () => {
    const settings = await loadNotificationSettings(
      configWith({
        'notification.retry_delays_minutes': '[1,5,15]',
        'notification.retry_count': '3',
      }),
    );

    expect(settings.retryDelaysMs).toEqual([60_000, 300_000, 900_000]);
  });

  it('uses only as many delays as the retry count allows', async () => {
    const settings = await loadNotificationSettings(
      configWith({
        'notification.retry_delays_minutes': '[1,5,15]',
        'notification.retry_count': '2',
      }),
    );

    expect(settings.retryDelaysMs).toEqual([60_000, 300_000]);
  });

  it('allows zero retries', async () => {
    const settings = await loadNotificationSettings(
      configWith({
        'notification.retry_delays_minutes': '[1,5,15]',
        'notification.retry_count': '0',
      }),
    );

    expect(settings.retryDelaysMs).toEqual([]);
  });

  it.each([
    ['not json', '3'],
    ['{"a":1}', '3'],
    ['[1,-5]', '3'],
    ['[1,"x"]', '3'],
    ['[1,5]', '-1'],
    ['[1,5]', '1.5'],
  ])('rejects invalid configuration (%s, %s)', async (delays, count) => {
    await expect(
      loadNotificationSettings(
        configWith({
          'notification.retry_delays_minutes': delays,
          'notification.retry_count': count,
        }),
      ),
    ).rejects.toThrow();
  });
});
