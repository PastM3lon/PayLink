import { money } from '../../shared/money';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import type { PaymentFailed } from '../../shared/payment-events';
import { NotificationService } from './notification.service';
import type { ChannelProvider, NotificationStore } from './notification.types';

const flush = () => new Promise((resolve) => setImmediate(resolve));

const paymentFailed: PaymentFailed = {
  type: 'PaymentFailed',
  payload: {
    paymentId: 'pay-2',
    accountId: 'acc-1',
    amount: money('350.00'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00Z'),
    reasonCode: 'BILLER_REFUSED',
  },
};

describe('NotificationService as an observer of payment events', () => {
  it('sends an SMS when a PaymentFailed event is published', async () => {
    const provider: ChannelProvider = {
      send: jest.fn().mockResolvedValue(undefined),
    };
    const store: NotificationStore = {
      create: jest.fn().mockResolvedValue('n-1'),
      recordAttempt: jest.fn().mockResolvedValue(undefined),
      setStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new NotificationService(
      provider,
      store,
      { retryDelaysMs: [] },
      jest.fn().mockResolvedValue(undefined),
    );
    const publisher = new PaymentEventPublisher();
    publisher.subscribe(service);

    publisher.publish(paymentFailed);
    await flush();

    expect(provider.send).toHaveBeenCalledWith(
      'acc-1',
      expect.stringContaining('failed'),
    );
    expect(store.setStatus).toHaveBeenCalledWith('n-1', 'DELIVERED');
  });
});
