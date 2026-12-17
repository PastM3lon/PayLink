import { PaymentState } from '@prisma/client';
import Decimal from 'decimal.js';
import { PaymentFraudHoldService } from './payment-fraud-hold.service';

const PAYMENT_ID = '00000000-0000-4000-8000-000000000020';
const PAYER_ID = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-17T12:00:00.000Z');

function createDependencies() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'wallet-id' }]),
    payment: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    wallet: {
      findUnique: jest.fn().mockResolvedValue({ id: 'wallet-id' }),
    },
    paymentTransition: {
      create: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (operation: (transaction: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  const fraudChain = {
    evaluate: jest.fn(),
  };
  const wallet = {
    placeHold: jest.fn(),
  };
  const service = new PaymentFraudHoldService(
    prisma as never,
    fraudChain as never,
    wallet as never,
  );

  return { service, tx, fraudChain, wallet };
}

describe('PaymentFraudHoldService state transitions', () => {
  it('writes a reject transition and conditional update for fraud rejection', async () => {
    const { service, tx, fraudChain } = createDependencies();
    tx.payment.findUnique.mockResolvedValue({
      payerId: PAYER_ID,
      amount: new Decimal('100'),
      total: new Decimal('102.50'),
      state: PaymentState.INITIATED,
    });
    fraudChain.evaluate.mockResolvedValue({
      passed: false,
      reason: 'fraud',
    });
    tx.payment.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.evaluateAndPlaceHold({
        paymentId: PAYMENT_ID,
        payerAccountId: PAYER_ID,
        idempotencyKey: 'key',
        now: NOW,
      }),
    ).resolves.toMatchObject({ status: 'fraud-rejected' });

    expect(tx.payment.updateMany).toHaveBeenCalledWith({
      where: { id: PAYMENT_ID, state: PaymentState.INITIATED },
      data: {
        state: PaymentState.REJECTED,
        rejectionReason: 'fraud',
      },
    });
    expect(tx.paymentTransition.create).toHaveBeenCalledWith({
      data: {
        paymentId: PAYMENT_ID,
        fromState: PaymentState.INITIATED,
        toState: PaymentState.REJECTED,
        event: 'reject',
        reason: 'fraud',
        occurredAt: NOW,
      },
    });
  });

  it('writes a hold transition after placing funds', async () => {
    const { service, tx, fraudChain, wallet } = createDependencies();
    tx.payment.findUnique.mockResolvedValue({
      payerId: PAYER_ID,
      amount: new Decimal('100'),
      total: new Decimal('102.50'),
      state: PaymentState.INITIATED,
    });
    fraudChain.evaluate.mockResolvedValue({
      passed: true,
      reason: null,
    });
    wallet.placeHold.mockResolvedValue({
      ok: true,
      holdId: 'hold-id',
      accountId: PAYER_ID,
      paymentId: PAYMENT_ID,
      amount: new Decimal('102.50'),
      status: 'HELD',
    });
    tx.payment.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.evaluateAndPlaceHold({
        paymentId: PAYMENT_ID,
        payerAccountId: PAYER_ID,
        idempotencyKey: 'key',
        now: NOW,
      }),
    ).resolves.toMatchObject({ status: 'held' });

    expect(tx.payment.updateMany).toHaveBeenCalledWith({
      where: { id: PAYMENT_ID, state: PaymentState.INITIATED },
      data: { state: PaymentState.FUNDS_HELD },
    });
    expect(tx.paymentTransition.create).toHaveBeenCalledWith({
      data: {
        paymentId: PAYMENT_ID,
        fromState: PaymentState.INITIATED,
        toState: PaymentState.FUNDS_HELD,
        event: 'holdFunds',
        reason: null,
        occurredAt: NOW,
      },
    });
  });

  it('does not write a transition when the conditional update misses', async () => {
    const { service, tx, fraudChain } = createDependencies();
    tx.payment.findUnique.mockResolvedValue({
      payerId: PAYER_ID,
      amount: new Decimal('100'),
      total: new Decimal('102.50'),
      state: PaymentState.INITIATED,
    });
    fraudChain.evaluate.mockResolvedValue({
      passed: false,
      reason: 'fraud',
    });
    tx.payment.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.evaluateAndPlaceHold({
        paymentId: PAYMENT_ID,
        payerAccountId: PAYER_ID,
        idempotencyKey: 'key',
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });

    expect(tx.paymentTransition.create).not.toHaveBeenCalled();
  });
});
