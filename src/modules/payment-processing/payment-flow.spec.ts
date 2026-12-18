import { BillerProtocol, PaymentState } from '@prisma/client';
import Decimal from 'decimal.js';
import { DomainError } from '../../shared/domain-error';
import {
  createAgentPaymentRequestFingerprint,
  createPaymentRequestFingerprint,
  type CreateAgentPaymentInput,
  PaymentFlowService,
  type CreatePaymentInput,
} from './payment-flow.service';

const CUSTOMER_ID = '00000000-0000-4000-8000-000000000001';
const BILLER_SERVICE_ID = '00000000-0000-4000-8000-000000000010';
const BILLER_ID = '00000000-0000-4000-8000-000000000011';
const PAYMENT_ID = '00000000-0000-4000-8000-000000000020';
const HOLD_ID = '00000000-0000-4000-8000-000000000021';
const NOW = new Date('2026-12-17T12:00:00.000Z');

function input(overrides: Partial<CreatePaymentInput> = {}): CreatePaymentInput {
  return {
    billerServiceId: BILLER_SERVICE_ID,
    amount: '100.00',
    billInput: { meter: '123' },
    ...overrides,
  };
}

function payment(overrides: Record<string, unknown> = {}) {
  return {
    id: PAYMENT_ID,
    reference: 'PAY-TEST',
    customerId: CUSTOMER_ID,
    payerId: CUSTOMER_ID,
    agentId: null,
    billerServiceId: BILLER_SERVICE_ID,
    inquiryId: null,
    billInput: { meter: '123' },
    amount: new Decimal('100.00'),
    fee: new Decimal('2.50'),
    total: new Decimal('102.50'),
    state: PaymentState.INITIATED,
    rejectionReason: null,
    failureReason: null,
    createdAt: NOW,
    ...overrides,
  };
}

function createDependencies() {
  const tx = {
    idempotencyRecord: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    billerService: {
      findUnique: jest.fn(),
    },
    inquiry: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    payment: {
      create: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
    hold: {
      findUnique: jest.fn(),
    },
    paymentTransition: {
      create: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (operation: (transaction: typeof tx) => unknown) =>
      operation(tx),
    ),
    payment: {
      findUnique: jest.fn((args: unknown) =>
        tx.payment.findUnique(args as never),
      ),
      findFirst: jest.fn(),
    },
  };
  const fraudHold = {
    evaluateAndPlaceHold: jest.fn(),
  };
  const wallet = {
    confirmHold: jest.fn(),
    releaseHold: jest.fn(),
  };
  const feeCalculator = {
    calculate: jest.fn(),
  };
  const configuration = {
    getDuration: jest.fn(),
    getAmountRange: jest.fn().mockResolvedValue({
      min: new Decimal('5'),
      max: new Decimal('10000'),
    }),
  };
  const commissionPolicy = {
    calculate: jest.fn(),
  };
  const gateway = {
    pay: jest.fn(),
  };
  const publisher = {
    publish: jest.fn(),
  };

  const service = new PaymentFlowService(
    prisma as never,
    fraudHold as never,
    wallet as never,
    feeCalculator as never,
    configuration as never,
    commissionPolicy as never,
    gateway as never,
    publisher as never,
  );

  return {
    service,
    tx,
    prisma,
    fraudHold,
    wallet,
    feeCalculator,
    configuration,
    gateway,
    publisher,
  };
}

function prepareGatewayAttempt(
  dependencies: ReturnType<typeof createDependencies>,
  options: {
    protocol: BillerProtocol;
    isAsynchronous: boolean;
  },
): void {
  const { tx, fraudHold, feeCalculator, configuration } = dependencies;
  tx.idempotencyRecord.findUnique.mockResolvedValue(null);
  tx.billerService.findUnique.mockResolvedValue({
    id: BILLER_SERVICE_ID,
    name: 'Electricity',
    active: true,
    feeType: 'FIXED',
    minAmount: new Decimal('5'),
    maxAmount: new Decimal('10000'),
    biller: {
      id: BILLER_ID,
      name: options.isAsynchronous ? 'TopUpNet' : 'ElectroCo',
      active: true,
      supportsLiveInquiry: false,
      isAsynchronous: options.isAsynchronous,
      protocol: options.protocol,
    },
  });
  tx.payment.create.mockResolvedValue(payment());
  tx.idempotencyRecord.create.mockResolvedValue({});
  feeCalculator.calculate.mockReturnValue({
    billAmount: new Decimal('100'),
    fee: new Decimal('2.50'),
    total: new Decimal('102.50'),
  });
  fraudHold.evaluateAndPlaceHold.mockResolvedValue({
    status: 'held',
    fraud: { passed: true },
    hold: { ok: true, holdId: HOLD_ID },
  });
  tx.payment.findUnique.mockResolvedValue(
    payment({ state: PaymentState.SENT_TO_BILLER }),
  );
  tx.payment.updateMany.mockResolvedValue({ count: 1 });
  configuration.getDuration.mockResolvedValue(10);
}

describe('PaymentFlowService', () => {
  it('looks up and compares a replay before biller or inquiry validation', async () => {
    const { service, tx } = createDependencies();
    const existing = payment({ state: PaymentState.COMPLETED });
    const requestFingerprint = createPaymentRequestFingerprint(input());
    tx.idempotencyRecord.findUnique.mockResolvedValue({
      requestFingerprint,
      payment: existing,
    });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ id: PAYMENT_ID, state: PaymentState.COMPLETED });
    expect(tx.billerService.findUnique).not.toHaveBeenCalled();
    expect(tx.inquiry.findUnique).not.toHaveBeenCalled();
  });

  it('normalizes 100 and 100.00 to the same fingerprint', () => {
    expect(createPaymentRequestFingerprint(input({ amount: '100' })))
      .toBe(createPaymentRequestFingerprint(input({ amount: '100.00' })));
  });

  it('keeps a fingerprint with very long bill input within the database field limit', () => {
    const fingerprint = createPaymentRequestFingerprint(
      input({ billInput: { accountReference: 'x'.repeat(10_000) } }),
    );

    expect(fingerprint.length).toBeLessThanOrEqual(191);
    expect(fingerprint).toHaveLength(64);
  });

  it('scopes an agent fingerprint to the customer within the database field limit', () => {
    const agentInput = (
      customerId: string,
    ): CreateAgentPaymentInput => ({ ...input(), customerId });

    const first = createAgentPaymentRequestFingerprint(
      agentInput('00000000-0000-4000-8000-000000000001'),
    );
    const second = createAgentPaymentRequestFingerprint(
      agentInput('00000000-0000-4000-8000-000000000002'),
    );

    expect(first).not.toBe(second);
    expect(first).toHaveLength(64);
  });

  it('rejects a different request fingerprint for the same key', async () => {
    const { service, tx } = createDependencies();
    const existing = payment();
    tx.idempotencyRecord.findUnique.mockResolvedValue({
      requestFingerprint: createPaymentRequestFingerprint(input()),
      payment: existing,
    });

    await expect(
      service.createPayment(
        input({ amount: '101.00' }),
        CUSTOMER_ID,
        'key',
        NOW,
      ),
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('requires an inquiry for a live-inquiry service', async () => {
    const { service, tx } = createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: true,
        isAsynchronous: false,
      },
    });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).rejects.toMatchObject({ code: 'INQUIRY_REQUIRED' });
  });

  it.each([
    {
      name: 'used',
      inquiry: {
        customerId: CUSTOMER_ID,
        billerServiceId: BILLER_SERVICE_ID,
        amountDue: new Decimal('100'),
        used: true,
      },
      code: 'INQUIRY_ALREADY_USED',
    },
    {
      name: 'not for this customer',
      inquiry: {
        customerId: '00000000-0000-4000-8000-000000000099',
        billerServiceId: BILLER_SERVICE_ID,
        amountDue: new Decimal('100'),
        used: false,
      },
      code: 'INQUIRY_NOT_FOR_CUSTOMER',
    },
    {
      name: 'for a different amount',
      inquiry: {
        customerId: CUSTOMER_ID,
        billerServiceId: BILLER_SERVICE_ID,
        amountDue: new Decimal('101'),
        used: false,
      },
      code: 'INQUIRY_AMOUNT_MISMATCH',
    },
  ])('refuses an inquiry $name', async ({ inquiry, code }) => {
    const { service, tx } = createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: true,
        isAsynchronous: false,
      },
    });
    tx.inquiry.findUnique.mockResolvedValue(inquiry);

    await expect(
      service.createPayment(
        input({ inquiryId: '00000000-0000-4000-8000-000000000030' }),
        CUSTOMER_ID,
        'key',
        NOW,
      ),
    ).rejects.toMatchObject({ code });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('holds NetCo money and leaves it in FUNDS_HELD', async () => {
    const { service, tx, fraudHold, feeCalculator, gateway } = createDependencies();
    const created = payment({ state: PaymentState.INITIATED });
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'NetCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
        protocol: 'BATCH_CSV',
      },
    });
    tx.payment.create.mockResolvedValue(created);
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.FUNDS_HELD }),
    );

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ state: PaymentState.FUNDS_HELD });
    expect(gateway.pay).not.toHaveBeenCalled();
  });

  it('marks a gateway error UNKNOWN and keeps the hold', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway, wallet } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.UNKNOWN }),
    );
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    gateway.pay.mockRejectedValue(new Error('gateway unavailable'));
    configuration.getDuration.mockResolvedValue(10);

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ state: PaymentState.UNKNOWN });
    expect(wallet.confirmHold).not.toHaveBeenCalled();
    expect(wallet.releaseHold).not.toHaveBeenCalled();
  });

  it('keeps an accepted asynchronous payment in SENT_TO_BILLER', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'TopUpNet',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: true,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.SENT_TO_BILLER }),
    );
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({ outcome: 'accepted' });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ state: PaymentState.SENT_TO_BILLER });
  });

  it('keeps a slow asynchronous response SENT_TO_BILLER with the hold and no failure event', async () => {
    const dependencies = createDependencies();
    const { service, tx, gateway, wallet, publisher } = dependencies;
    prepareGatewayAttempt(dependencies, {
      protocol: BillerProtocol.REST_JSON_ASYNC,
      isAsynchronous: true,
    });
    gateway.pay.mockImplementation(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ outcome: 'accepted' }), 12_000);
        }),
    );

    jest.useFakeTimers();
    try {
      const paymentPromise = service.createPayment(
        input(),
        CUSTOMER_ID,
        'key',
        NOW,
      );
      await jest.advanceTimersByTimeAsync(0);
      expect(gateway.pay).toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(12_000);

      await expect(paymentPromise).resolves.toMatchObject({
        state: PaymentState.SENT_TO_BILLER,
      });
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }

    expect(wallet.confirmHold).not.toHaveBeenCalled();
    expect(wallet.releaseHold).not.toHaveBeenCalled();
    expect(tx.paymentTransition.create).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ toState: PaymentState.UNKNOWN }),
      }),
    );
    expect(publisher.publish).not.toHaveBeenCalled();
  });

  it.each([
    { description: 'returns unclear', result: 'unclear' },
    { description: 'throws', result: 'throw' },
  ])(
    'keeps asynchronous payments SENT_TO_BILLER when the gateway $description',
    async ({ result }) => {
      const dependencies = createDependencies();
      const { service, tx, gateway, wallet } = dependencies;
      prepareGatewayAttempt(dependencies, {
        protocol: BillerProtocol.REST_JSON_ASYNC,
        isAsynchronous: true,
      });
      if (result === 'unclear') {
        gateway.pay.mockResolvedValue({
          outcome: 'unclear',
          reason: 'response unavailable',
        });
      } else {
        gateway.pay.mockRejectedValue(new Error('gateway unavailable'));
      }

      await expect(
        service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
      ).resolves.toMatchObject({ state: PaymentState.SENT_TO_BILLER });
      expect(wallet.confirmHold).not.toHaveBeenCalled();
      expect(wallet.releaseHold).not.toHaveBeenCalled();
      expect(tx.paymentTransition.create).not.toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ toState: PaymentState.UNKNOWN }),
        }),
      );
    },
  );

  it.each([
    BillerProtocol.REST_JSON,
    BillerProtocol.SOAP_XML,
  ])(
    'still marks synchronous billers UNKNOWN when the gateway exceeds 10 seconds (%s)',
    async (protocol) => {
      const dependencies = createDependencies();
      const { service, tx, gateway, wallet } = dependencies;
      prepareGatewayAttempt(dependencies, {
        protocol,
        isAsynchronous: false,
      });
      tx.payment.findUnique.mockResolvedValue(
        payment({ state: PaymentState.UNKNOWN }),
      );
      gateway.pay.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ outcome: 'confirmed' }), 12_000);
          }),
      );

      jest.useFakeTimers();
      try {
        const paymentPromise = service.createPayment(
          input(),
          CUSTOMER_ID,
          'key',
          NOW,
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(gateway.pay).toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(12_000);

        await expect(paymentPromise).resolves.toMatchObject({
          state: PaymentState.UNKNOWN,
        });
      } finally {
        jest.clearAllTimers();
        jest.useRealTimers();
      }

      expect(wallet.confirmHold).not.toHaveBeenCalled();
      expect(wallet.releaseHold).not.toHaveBeenCalled();
    },
  );

  it('confirms a hold and completes in the same transaction', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway, wallet } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique
      .mockResolvedValueOnce(payment({ state: PaymentState.SENT_TO_BILLER }))
      .mockResolvedValue(payment({ state: PaymentState.COMPLETED }));
    tx.hold.findUnique.mockResolvedValue({ id: HOLD_ID });
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({ outcome: 'confirmed' });
    wallet.confirmHold.mockResolvedValue({ confirmed: true });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ state: PaymentState.COMPLETED });
    expect(wallet.confirmHold).toHaveBeenCalledWith(
      HOLD_ID,
      { fee: expect.any(Decimal) },
      tx,
    );
  });

  it('fails, releases, and refunds in the same transaction', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway, wallet } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.REFUNDED }),
    );
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({
      outcome: 'refused',
      reason: 'biller refused',
    });
    wallet.releaseHold.mockResolvedValue({ released: true });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).resolves.toMatchObject({ state: PaymentState.REFUNDED });
    expect(wallet.releaseHold).toHaveBeenCalledWith(HOLD_ID, tx);
  });

  it('does not confirm a hold when the state update misses', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway, wallet } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.SENT_TO_BILLER }),
    );
    tx.hold.findUnique.mockResolvedValue({ id: HOLD_ID });
    tx.payment.updateMany.mockResolvedValue({ count: 0 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({ outcome: 'confirmed' });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).rejects.toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });
    expect(wallet.confirmHold).not.toHaveBeenCalled();
  });

  it('does not release a hold when the state update misses', async () => {
    const { service, tx, fraudHold, feeCalculator, configuration, gateway, wallet } =
      createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    tx.payment.create.mockResolvedValue(payment());
    tx.idempotencyRecord.create.mockResolvedValue({});
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.updateMany.mockResolvedValue({ count: 0 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({
      outcome: 'refused',
      reason: 'biller refused',
    });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).rejects.toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });
    expect(wallet.releaseHold).not.toHaveBeenCalled();
  });

  it('fails before creation when no fee rule matches the service name', async () => {
    const { service, tx, feeCalculator } = createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Unknown Service',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    feeCalculator.calculate.mockImplementation(() => {
      throw new Error('No fee rule configured');
    });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).rejects.toThrow('No fee rule configured');
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('waits for a duplicate request that arrives while the original is processing', async () => {
    const {
      service,
      tx,
      prisma,
      fraudHold,
      feeCalculator,
      configuration,
      gateway,
    } = createDependencies();
    const existing = payment({ state: PaymentState.SENT_TO_BILLER });
    const fingerprint = createPaymentRequestFingerprint(input());
    let committed = false;
    tx.idempotencyRecord.findUnique.mockImplementation(async () =>
      committed
        ? { requestFingerprint: fingerprint, payment: existing }
        : null,
    );
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: true,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });
    let createdCount = 0;
    tx.payment.create.mockImplementation(async () => {
      if (createdCount === 0) {
        createdCount += 1;
        committed = true;
      }
      return existing;
    });
    let idempotencyCreateCount = 0;
    tx.idempotencyRecord.create.mockImplementation(async () => {
      idempotencyCreateCount += 1;
      if (idempotencyCreateCount > 1) {
        throw {
          code: 'P2002',
          meta: { target: ['customer_id', 'idempotency_key'] },
        };
      }
      return {};
    });
    feeCalculator.calculate.mockReturnValue({
      billAmount: new Decimal('100'),
      fee: new Decimal('2.50'),
      total: new Decimal('102.50'),
    });
    fraudHold.evaluateAndPlaceHold.mockResolvedValue({
      status: 'held',
      fraud: { passed: true },
      hold: { ok: true, holdId: HOLD_ID },
    });
    tx.payment.updateMany.mockResolvedValue({ count: 1 });
    configuration.getDuration.mockResolvedValue(10);
    gateway.pay.mockResolvedValue({ outcome: 'accepted' });
    prisma.payment.findUnique.mockResolvedValue(
      payment({ state: PaymentState.COMPLETED }),
    );

    const first = service.createPayment(input(), CUSTOMER_ID, 'key', NOW);
    const duplicate = service.createPayment(input(), CUSTOMER_ID, 'key', NOW);

    await expect(Promise.all([first, duplicate])).resolves.toEqual([
      expect.objectContaining({ id: PAYMENT_ID }),
      expect.objectContaining({ id: PAYMENT_ID }),
    ]);
    expect(createdCount).toBe(1);
  });

  it('returns a domain error for an inactive biller', async () => {
    const { service, tx } = createDependencies();
    tx.idempotencyRecord.findUnique.mockResolvedValue(null);
    tx.billerService.findUnique.mockResolvedValue({
      id: BILLER_SERVICE_ID,
      name: 'Electricity',
      active: true,
      feeType: 'FIXED',
      minAmount: new Decimal('5'),
      maxAmount: new Decimal('10000'),
      biller: {
        id: BILLER_ID,
        name: 'ElectroCo',
        active: false,
        supportsLiveInquiry: false,
        isAsynchronous: false,
      },
    });

    await expect(
      service.createPayment(input(), CUSTOMER_ID, 'key', NOW),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it('formats payment money values with two decimal places', async () => {
    const { service, prisma } = createDependencies();
    prisma.payment.findFirst.mockResolvedValue(payment({
      state: PaymentState.COMPLETED,
    }));

    await expect(
      service.getPayment('PAY-TEST', CUSTOMER_ID),
    ).resolves.toMatchObject({
      amount: '100.00',
      fee: '2.50',
      total: '102.50',
    });
  });
});
