import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  BillerProtocol,
  FeeType,
  PaymentState,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';
import { NOTIFICATION_OBSERVER } from '../notifications/notification.tokens';
import {
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { FakeBillerGateway } from './biller-gateway';

const INITIAL_BALANCE = '1000.00';
const BILL_AMOUNT = '100.00';
const PAYMENT_INPUT = {
  amount: BILL_AMOUNT,
  billInput: { accountNumber: 'fixture-account' },
};

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

describe('POST /payments idempotency (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let gateway: FakeBillerGateway;
  let gatewayPay: jest.SpyInstance;
  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();

  jest.setTimeout(60_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_OBSERVER)
      .useValue({ handle: jest.fn().mockResolvedValue(undefined) })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    configuration = app.get(ConfigurationService);
    gateway = app.get(FakeBillerGateway);
  });

  beforeEach(async () => {
    fixtures = createFixtureScope();
    savedSettings = new Map<string, SavedSetting | null>();
    const admin = await createTestAccount(prisma, fixtures, AccountRole.ADMIN);
    const values = [
      [CONFIGURATION_KEYS.dailyLimits.basic, '5000.00'],
      [CONFIGURATION_KEYS.dailyLimits.verified, '30000.00'],
      [CONFIGURATION_KEYS.paymentAmount.min, '5.00'],
      [CONFIGURATION_KEYS.paymentAmount.max, '10000.00'],
      [CONFIGURATION_KEYS.velocity.maxPayments, '5'],
      [CONFIGURATION_KEYS.velocity.windowSeconds, '60'],
      [CONFIGURATION_KEYS.velocity.blockMinutes, '10'],
      [CONFIGURATION_KEYS.biller.timeoutSeconds, '10'],
      [CONFIGURATION_KEYS.notification.retryCount, '3'],
      [CONFIGURATION_KEYS.notification.retryDelaysMinutes, '[1,5,15]'],
      [CONFIGURATION_KEYS.system.feeIncomeAccountId, admin.accountId],
    ] as const;
    for (const [key, value] of values) {
      await setConfiguration(key, value, admin.accountId);
    }

    gatewayPay = jest
      .spyOn(gateway, 'pay')
      .mockResolvedValue({ outcome: 'confirmed' });
  });

  afterEach(async () => {
    gatewayPay.mockRestore();
    for (const [key, value] of savedSettings) {
      if (value) {
        await prisma.configurationSetting.update({
          where: { key },
          data: value,
        });
      }
      configuration.invalidate(key);
    }

    if (fixtures.accountIds.size > 0) {
      const payments = await prisma.payment.findMany({
        where: { customerId: { in: [...fixtures.accountIds] } },
        select: { id: true },
      });
      for (const payment of payments) {
        fixtures.paymentIds.add(payment.id);
      }
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns one payment for simultaneous duplicates without live inquiry', async () => {
    const customer = await createCustomerWithBalance();
    const serviceId = await createBillerService(false);
    const input = { ...PAYMENT_INPUT, billerServiceId: serviceId };

    const responses = await Promise.all([
      sendPayment(customer.accountId, input, 'duplicate-no-inquiry'),
      sendPayment(customer.accountId, input, 'duplicate-no-inquiry'),
    ]);

    expectSuccessfulDuplicateResponses(responses);
    await expectSinglePaymentHoldAndGatewayCall(customer.accountId, serviceId);
  });

  it('returns one payment for simultaneous duplicates using the same live inquiry', async () => {
    const customer = await createCustomerWithBalance();
    const serviceId = await createBillerService(true);
    const inquiryId = await createInquiry(customer.accountId, serviceId);
    const input = {
      ...PAYMENT_INPUT,
      billerServiceId: serviceId,
      inquiryId,
    };

    const responses = await Promise.all([
      sendPayment(customer.accountId, input, 'duplicate-live-inquiry'),
      sendPayment(customer.accountId, input, 'duplicate-live-inquiry'),
    ]);

    expectSuccessfulDuplicateResponses(responses);
    await expectSinglePaymentHoldAndGatewayCall(customer.accountId, serviceId);
  });

  it('waits beyond five seconds for the original slow payment to finish', async () => {
    const customer = await createCustomerWithBalance();
    const serviceId = await createBillerService(false);
    const input = { ...PAYMENT_INPUT, billerServiceId: serviceId };
    let signalGatewayStarted!: () => void;
    const gatewayStarted = new Promise<void>((resolve) => {
      signalGatewayStarted = resolve;
    });
    let signalFirstResponse!: () => void;
    const firstResponseReturned = new Promise<void>((resolve) => {
      signalFirstResponse = resolve;
    });
    gatewayPay.mockImplementation(async () => {
      signalGatewayStarted();
      await delay(6_500);
      return { outcome: 'confirmed' };
    });

    const firstRequest = sendPayment(
      customer.accountId,
      input,
      'duplicate-slow-payment',
    ).then((response) => {
      signalFirstResponse();
      return response;
    });
    await expect(
      Promise.race([
        gatewayStarted.then(() => 'gateway-started'),
        firstResponseReturned.then(() => 'response-returned'),
      ]),
    ).resolves.toBe('gateway-started');
    const duplicateRequest = sendPayment(
      customer.accountId,
      input,
      'duplicate-slow-payment',
    );
    const responses = await Promise.all([firstRequest, duplicateRequest]);

    expectSuccessfulDuplicateResponses(responses);
    await expectSinglePaymentHoldAndGatewayCall(customer.accountId, serviceId);
  });

  it('allows only one distinct idempotency key to consume a live inquiry', async () => {
    const customer = await createCustomerWithBalance();
    const serviceId = await createBillerService(true);
    const inquiryId = await createInquiry(customer.accountId, serviceId);
    const input = {
      ...PAYMENT_INPUT,
      billerServiceId: serviceId,
      inquiryId,
    };

    const responses = await Promise.all([
      sendPayment(customer.accountId, input, 'first-inquiry-key'),
      sendPayment(customer.accountId, input, 'second-inquiry-key'),
    ]);

    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status !== 201)).toHaveLength(1);
    await expectSinglePaymentHoldAndGatewayCall(customer.accountId, serviceId);
    await expect(
      prisma.inquiry.findUniqueOrThrow({ where: { id: inquiryId } }),
    ).resolves.toMatchObject({ used: true });
  });

  it('stores and replays an out-of-range amount as rejected without a hold', async () => {
    const customer = await createCustomerWithBalance();
    const serviceId = await createBillerService(false);
    const input = {
      ...PAYMENT_INPUT,
      amount: '4.99',
      billerServiceId: serviceId,
    };

    const first = await sendPayment(
      customer.accountId,
      input,
      'out-of-range-payment',
    );
    const replay = await sendPayment(
      customer.accountId,
      input,
      'out-of-range-payment',
    );

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body).toMatchObject({
      reference: first.body.reference,
      state: PaymentState.REJECTED,
    });
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: first.body.reference },
    });
    expect(payment.rejectionReason).toBe(
      'Amount outside the allowed payment range.',
    );
    await expect(
      prisma.hold.count({ where: { paymentId: payment.id } }),
    ).resolves.toBe(0);
    await expect(
      prisma.payment.count({
        where: { customerId: customer.accountId, billerServiceId: serviceId },
      }),
    ).resolves.toBe(1);
    expect(gatewayPay).not.toHaveBeenCalled();
  });

  async function setConfiguration(
    key: string,
    value: string,
    updatedBy: string,
  ): Promise<void> {
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true, updatedBy: true, updatedAt: true },
    });
    if (!savedSettings.has(key)) {
      savedSettings.set(key, existing);
    }
    if (existing) {
      await prisma.configurationSetting.update({
        where: { key },
        data: { value, updatedBy, updatedAt: new Date() },
      });
    } else {
      const created = await prisma.configurationSetting.create({
        data: { key, value, updatedBy, updatedAt: new Date() },
      });
      fixtures.configurationSettingIds.add(created.id);
    }
    configuration.invalidate(key);
  }

  async function createCustomerWithBalance(): Promise<{ accountId: string }> {
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      customer.walletId,
      INITIAL_BALANCE,
    );
    return customer;
  }

  async function createBillerService(supportsLiveInquiry: boolean): Promise<string> {
    const biller = await prisma.biller.create({
      data: {
        name: `Idempotency test biller ${randomUUID()}`,
        protocol: BillerProtocol.REST_JSON,
        active: true,
        supportsLiveInquiry,
        supportsStatusQuery: true,
        isAsynchronous: false,
      },
    });
    fixtures.billerIds.add(biller.id);
    const service = await prisma.billerService.create({
      data: {
        billerId: biller.id,
        name: 'electricity',
        requiredFields: {},
        minAmount: '5.00',
        maxAmount: '10000.00',
        feeType: FeeType.FIXED,
        active: true,
      },
    });
    fixtures.billerServiceIds.add(service.id);
    return service.id;
  }

  async function createInquiry(
    customerId: string,
    billerServiceId: string,
  ): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        customerId,
        billerServiceId,
        billInput: PAYMENT_INPUT.billInput,
        amountDue: BILL_AMOUNT,
        fee: '2.50',
        total: '102.50',
      },
    });
    fixtures.inquiryIds.add(inquiry.id);
    return inquiry.id;
  }

  function sendPayment(
    customerId: string,
    input: Record<string, unknown>,
    key: string,
  ) {
    return request(app.getHttpServer())
      .post('/payments')
      .set('X-Account-Id', customerId)
      .set('Idempotency-Key', key)
      .send(input);
  }

  function expectSuccessfulDuplicateResponses(
    responses: Array<{ status: number; body: { reference: string; state: string } }>,
  ): void {
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(responses[0].body.reference).toBe(responses[1].body.reference);
    expect(responses[0].body.state).toBe(PaymentState.COMPLETED);
    expect(responses[1].body.state).toBe(PaymentState.COMPLETED);
  }

  async function expectSinglePaymentHoldAndGatewayCall(
    customerId: string,
    billerServiceId: string,
  ): Promise<void> {
    const payments = await prisma.payment.findMany({
      where: { customerId, billerServiceId },
      select: { id: true },
    });
    expect(payments).toHaveLength(1);
    await expect(
      prisma.hold.count({ where: { paymentId: payments[0].id } }),
    ).resolves.toBe(1);
    expect(gatewayPay).toHaveBeenCalledTimes(1);
  }
});

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
