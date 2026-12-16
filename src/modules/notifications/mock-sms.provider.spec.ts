import { MockSmsProvider } from './mock-sms.provider';

describe('MockSmsProvider', () => {
  it('remembers the messages it sends', async () => {
    const provider = new MockSmsProvider();
    provider.setDown(false);

    await provider.send('acc-1', 'hello');

    expect(provider.sent).toEqual([{ recipientId: 'acc-1', body: 'hello' }]);
  });

  it('fails on purpose while it is set down, and recovers afterwards', async () => {
    const provider = new MockSmsProvider();
    provider.setDown(true);

    await expect(provider.send('acc-1', 'hello')).rejects.toThrow(
      'SMS provider unavailable',
    );
    expect(provider.sent).toHaveLength(0);

    provider.setDown(false);
    await expect(provider.send('acc-1', 'hello')).resolves.toBeUndefined();
  });
});
