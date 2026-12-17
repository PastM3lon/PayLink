import { Logger } from '@nestjs/common';
import { money } from './money';
import {
  PaymentEventPublisher,
  type PaymentEventObserver,
} from './payment-event-publisher';
import type { PaymentCompleted } from './payment-events';

const event: PaymentCompleted = {
  type: 'PaymentCompleted',
  payload: {
    paymentId: 'pay-1',
    accountId: 'acc-1',
    amount: money('352.50'),
    currency: 'EGP',
    occurredAt: new Date('2026-12-14T10:00:00Z'),
  },
};

/** Lets every already-started observer finish (they are not awaited). */
const flush = () => new Promise((resolve) => setImmediate(resolve));

const recordingObserver = (): PaymentEventObserver & { handle: jest.Mock } => ({
  handle: jest.fn().mockResolvedValue(undefined),
});

describe('PaymentEventPublisher (Observer pattern)', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('delivers a published event to every subscribed observer', async () => {
    const publisher = new PaymentEventPublisher();
    const first = recordingObserver();
    const second = recordingObserver();
    publisher.subscribe(first);
    publisher.subscribe(second);

    publisher.publish(event);
    await flush();

    expect(first.handle).toHaveBeenCalledWith(event);
    expect(second.handle).toHaveBeenCalledWith(event);
  });

  it('stops calling an observer after it unsubscribes', async () => {
    const publisher = new PaymentEventPublisher();
    const observer = recordingObserver();
    const unsubscribe = publisher.subscribe(observer);

    unsubscribe();
    publisher.publish(event);
    await flush();

    expect(observer.handle).not.toHaveBeenCalled();
  });

  it('a failing observer neither stops the others nor makes publish throw', async () => {
    const publisher = new PaymentEventPublisher();
    const rejecting: PaymentEventObserver = {
      handle: jest.fn().mockRejectedValue(new Error('boom')),
    };
    const throwing: PaymentEventObserver = {
      handle: jest.fn().mockImplementation(() => {
        throw new Error('boom');
      }),
    };
    const healthy = recordingObserver();
    publisher.subscribe(rejecting);
    publisher.subscribe(throwing);
    publisher.subscribe(healthy);

    expect(() => publisher.publish(event)).not.toThrow();
    await flush();

    expect(healthy.handle).toHaveBeenCalledWith(event);
  });

  it('does not wait for a slow observer (the payment must never be blocked)', async () => {
    const publisher = new PaymentEventPublisher();
    const stuck: PaymentEventObserver = {
      handle: () => new Promise<void>(() => undefined), // never finishes
    };
    const fast = recordingObserver();
    publisher.subscribe(stuck);
    publisher.subscribe(fast);

    publisher.publish(event);
    await flush();

    expect(fast.handle).toHaveBeenCalledWith(event);
  });
});
