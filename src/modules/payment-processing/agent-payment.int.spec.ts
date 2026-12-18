import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  BillerProtocol,
  FeeType,
  LedgerEntryType,
  PaymentState,
  Prisma,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import Decimal from 'decimal.js';
import { DateTime } from 'luxon';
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
import { BILLER_GATEWAY, FakeBillerGateway } from './biller-gateway';
import { PaymentFlowService } from './payment-flow.service';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import type { PaymentEvent } from '../../shared/payment-events';

const BILL_AMOUNT = '100.00';
const BILL_INPUT = { accountNumber: 'agent-payment-fixture' };

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

describe('POST /agent/payments (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let gateway: FakeBillerGateway;
  let publisher: PaymentEventPublisher;
  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();
  let publishedEvents: PaymentEvent[] = [];
  let unsubscribe: (() => void) | undefined;

  jest.setTimeout(60_000);

  beforeAll(async () => {
    gateway = new FakeBillerGateway();
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_OBSERVER)
      .useValue({ handle: jest.fn().mockResolvedValue(undefined) })
      .overrideProvider(BILLER_GATEWAY)
      .useValue(gateway)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    configuration = app.get(ConfigurationService);
    publisher = app.get(PaymentEventPublisher);
  });

  beforeEach(async () => {
    fixtures = createFixtureScope();
    savedSettings = new Map<string, SavedSetting | null>();
    publishedEvents = [];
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
      [CONFIGURATION_KEYS.fees.electricityFixed, '2.50'],
      [CONFIGURATION_KEYS.fees.waterFixed, '2.50'],
      [CONFIGURATION_KEYS.fees.mobileRatePercent, '1.5'],
      [CONFIGURATION_KEYS.fees.mobileMinimum, '1.00'],
      [CONFIGURATION_KEYS.fees.internetThreshold, '200.00'],
      [CONFIGURATION_KEYS.fees.internetUpToThreshold, '2.00'],
      [CONFIGURATION_KEYS.fees.internetAboveThreshold, '4.00'],
      [CONFIGURATION_KEYS.agent.commissionSharePercent, '40'],
      [CONFIGURATION_KEYS.system.timeZone, 'Africa/Cairo'],
      [CONFIGURATION_KEYS.notification.retryCount, '3'],
      [CONFIGURATION_KEYS.notification.retryDelaysMinutes, '[1,5,15]'],
      [CONFIGURATION_KEYS.system.feeIncomeAccountId, admin.accountId],
    ] as const;
    for (const [key, value] of values) {
      await setConfiguration(key, value, admin.accountId);
    }

    unsubscribe = publisher.subscribe({
      handle: (event) => {
        publishedEvents.push(event);
      },
    });
  });

  afterEach(async () => {
    unsubscribe?.();
    unsubscribe = undefined;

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
      const accountIds = [...fixtures.accountIds];
      const payments = await prisma.payment.findMany({
        where: {
          OR: [
            { customerId: { in: accountIds } },
            { payerId: { in: accountIds } },
            { agentId: { in: accountIds } },
          ],
        },
        select: { id: true },
      });
      for (const payment of payments) {
        fixtures.paymentIds.add(payment.id);
      }
    }

    if (fixtures.billerIds.size > 0) {
      await prisma.promotion.deleteMany({
        where: { billerId: { in: [...fixtures.billerIds] } },
      });
    }

    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    app.close();
  });

  it('AC-1 records the customer and agent roles, holds agent funds, and allows both to read the payment', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(true);
    const inquiryId = await createInquiry(
      customer.accountId,
      billerService.serviceId,
    );

    const response = await submitAgentPayment(agent.accountId, {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      inquiryId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    }, 'agent-ac1');

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.COMPLETED);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    expect(payment).toMatchObject({
      customerId: customer.accountId,
      payerId: agent.accountId,
      agentId: agent.accountId,
      inquiryId,
    });
    expect(
      await prisma.hold.findUniqueOrThrow({
        where: { paymentId: payment.id },
      }),
    ).toMatchObject({
      walletId: agent.walletId,
      amount: new Prisma.Decimal('102.50'),
    });
    expect(
      await request(app.getHttpServer())
        .get(`/payments/${payment.reference}`)
        .set('X-Account-Id', customer.accountId),
    ).toMatchObject({ status: 200 });
    expect(
      await request(app.getHttpServer())
        .get(`/payments/${payment.reference}`)
        .set('X-Account-Id', agent.accountId),
    ).toMatchObject({ status: 200 });
    await flushEvents();
    expect(eventRecipients('PaymentCompleted')).toEqual(
      expect.arrayContaining([customer.accountId, agent.accountId]),
    );
  });

  it('AC-2 rejects an agent with insufficient funds without creating a hold or commission', async () => {
    const { customer, agent } = await createAccounts();
    const billerService = await createBillerService(true);
    const inquiryId = await createInquiry(
      customer.accountId,
      billerService.serviceId,
    );

    const response = await submitAgentPayment(agent.accountId, {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      inquiryId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    }, 'agent-ac2');

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.REJECTED);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    expect(payment.rejectionReason).toBe('insufficient funds');
    await expect(
      prisma.hold.count({ where: { paymentId: payment.id } }),
    ).resolves.toBe(0);
    await expectCommissionCount(payment.id, 0);
    await flushEvents();
    expect(eventRecipients('PaymentRejected')).toEqual([agent.accountId]);
    expect(eventRecipients('PaymentRejected')).not.toContain(customer.accountId);
  });

  it('AC-3 refuses a non-agent without creating a payment', async () => {
    const { customer } = await createAccounts();
    const otherCustomer = await createTestAccount(prisma, fixtures);
    const billerService = await createBillerService(false);

    const response = await submitAgentPayment(customer.accountId, {
      customerId: otherCustomer.accountId,
      billerServiceId: billerService.serviceId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    }, 'agent-ac3');

    expect(response.status).toBe(403);
    expect(response.body.code).toBe('FORBIDDEN');
    await expect(
      prisma.payment.count({
        where: { customerId: otherCustomer.accountId },
      }),
    ).resolves.toBe(0);
    expect(publishedEvents).toHaveLength(0);
  });

  it('AC-4 credits a rounded commission exactly once on completion', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(true);
    const inquiryId = await createInquiry(
      customer.accountId,
      billerService.serviceId,
    );
    const input = {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      inquiryId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    };

    const first = await submitAgentPayment(agent.accountId, input, 'agent-ac4');
    const replay = await submitAgentPayment(agent.accountId, input, 'agent-ac4');

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.reference).toBe(first.body.reference);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: first.body.reference },
    });
    await expectCommissionCount(payment.id, 1);
    const commission = await prisma.ledgerEntry.findFirstOrThrow({
      where: {
        paymentId: payment.id,
        agentId: agent.accountId,
        type: LedgerEntryType.COMMISSION,
      },
    });
    expect(commission.amount.toFixed(2)).toBe('1.00');
    await flushEvents();
    expect(eventRecipients('PaymentCompleted')).toEqual(
      expect.arrayContaining([customer.accountId, agent.accountId]),
    );
  });

  it('AC-5 does not credit commission on rejection or refund after a biller refusal', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(false);
    const input = {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    };
    gateway.enqueue({ outcome: 'refused', reason: 'biller refused payment' });

    const response = await submitAgentPayment(agent.accountId, input, 'agent-ac5');

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.REFUNDED);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    const transitions = await prisma.paymentTransition.findMany({
      where: { paymentId: payment.id },
      select: { toState: true },
    });
    expect(transitions.map((transition) => transition.toState)).toContain(
      PaymentState.FAILED,
    );
    expect(transitions.map((transition) => transition.toState)).toContain(
      PaymentState.REFUNDED,
    );
    await expectCommissionCount(payment.id, 0);
    await flushEvents();
    expect(eventRecipients('PaymentFailed')).toEqual(
      expect.arrayContaining([customer.accountId, agent.accountId]),
    );
  });

  it('AC-6 awards no commission when a promotion makes the fee zero', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(false);
    const date = DateTime.now().setZone('Africa/Cairo').toISODate();
    if (!date) {
      throw new Error('Could not determine the current date in Africa/Cairo');
    }
    await prisma.promotion.create({
      data: {
        billerId: billerService.billerId,
        startDate: new Date(`${date}T00:00:00.000Z`),
        endDate: new Date(`${date}T00:00:00.000Z`),
      },
    });

    const response = await submitAgentPayment(agent.accountId, {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    }, 'agent-ac6');

    expect(response.status).toBe(201);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    expect(payment.fee.toFixed(2)).toBe('0.00');
    expect(payment.total.toFixed(2)).toBe(BILL_AMOUNT);
    await expectCommissionCount(payment.id, 0);
  });

  it('AC-7 credits commission only when an UNKNOWN agent payment is confirmed', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(false);
    gateway.enqueue({ outcome: 'unclear' });

    const response = await submitAgentPayment(agent.accountId, {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    }, 'agent-ac7');

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.UNKNOWN);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    await expectCommissionCount(payment.id, 0);

    await invokeCompletePayment(
      app.get(PaymentFlowService),
      payment.id,
      new Date(),
    );
    await expect(
      prisma.payment.findUniqueOrThrow({ where: { id: payment.id } }),
    ).resolves.toMatchObject({ state: PaymentState.COMPLETED });
    await expectCommissionCount(payment.id, 1);
    await expect(
      invokeCompletePayment(
        app.get(PaymentFlowService),
        payment.id,
        new Date(),
      ),
    ).rejects.toMatchObject({ code: 'PAYMENT_STATE_CONFLICT' });
    await expectCommissionCount(payment.id, 1);
    await flushEvents();
    expect(eventRecipients('PaymentCompleted')).toEqual(
      expect.arrayContaining([customer.accountId, agent.accountId]),
    );
  });

  it('AC-8 applies the daily limit to the agent payer, not the customer', async () => {
    const { customer, agent } = await createAccounts('1000.00');
    const billerService = await createBillerService(false);
    await prisma.payment.create({
      data: {
        reference: `prior-agent-payment-${randomUUID()}`,
        customerId: customer.accountId,
        payerId: agent.accountId,
        agentId: agent.accountId,
        billerServiceId: billerService.serviceId,
        billInput: {},
        amount: new Prisma.Decimal('4800.00'),
        fee: new Prisma.Decimal('0.00'),
        total: new Prisma.Decimal('4800.00'),
        state: PaymentState.COMPLETED,
        createdAt: new Date(),
      },
    });

    const response = await submitAgentPayment(agent.accountId, {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      amount: '300.00',
      billInput: BILL_INPUT,
    }, 'agent-ac8');

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.REJECTED);
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });
    expect(payment.rejectionReason).toBe('daily limit exceeded');
    await expect(
      prisma.payment.count({
        where: {
          payerId: customer.accountId,
          state: PaymentState.COMPLETED,
        },
      }),
    ).resolves.toBe(0);
    await expect(
      prisma.hold.count({ where: { paymentId: payment.id } }),
    ).resolves.toBe(0);
    await expectCommissionCount(payment.id, 0);
    await flushEvents();
    expect(eventRecipients('PaymentRejected')).toEqual([agent.accountId]);
  });

  it('scopes an identical key to each agent, even for the same customer', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const agentOne = await createAccountWithBalance(
      AccountRole.AGENT,
      '1000.00',
    );
    const agentTwo = await createAccountWithBalance(
      AccountRole.AGENT,
      '1000.00',
    );
    const billerService = await createBillerService(false);
    const input = {
      customerId: customer.accountId,
      billerServiceId: billerService.serviceId,
      amount: BILL_AMOUNT,
      billInput: BILL_INPUT,
    };

    const [first, second] = await Promise.all([
      submitAgentPayment(agentOne.accountId, input, 'shared-agent-key'),
      submitAgentPayment(agentTwo.accountId, input, 'shared-agent-key'),
    ]);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.reference).not.toBe(second.body.reference);
    const records = await prisma.idempotencyRecord.findMany({
      where: {
        idempotencyKey: 'shared-agent-key',
        customerId: { in: [agentOne.accountId, agentTwo.accountId] },
      },
    });
    expect(records).toHaveLength(2);
    const payments = await prisma.payment.findMany({
      where: { customerId: customer.accountId, billerServiceId: billerService.serviceId },
    });
    expect(payments).toHaveLength(2);
    expect(new Set(payments.map((payment) => payment.agentId))).toEqual(
      new Set([agentOne.accountId, agentTwo.accountId]),
    );
    expect(
      payments.map((payment) => ({
        state: payment.state,
        rejectionReason: payment.rejectionReason,
      })),
    ).toEqual([
      { state: PaymentState.COMPLETED, rejectionReason: null },
      { state: PaymentState.COMPLETED, rejectionReason: null },
    ]);
    const commissions = await prisma.ledgerEntry.findMany({
      where: {
        paymentId: { in: payments.map((payment) => payment.id) },
        type: LedgerEntryType.COMMISSION,
      },
      select: { paymentId: true, agentId: true, amount: true },
    });
    expect(commissions).toHaveLength(2);
    expect(new Set(commissions.map((entry) => entry.paymentId))).toEqual(
      new Set(payments.map((payment) => payment.id)),
    );
    expect(commissions.map((entry) => entry.agentId)).toEqual(
      expect.arrayContaining([agentOne.accountId, agentTwo.accountId]),
    );

    const differentCustomer = await createTestAccount(prisma, fixtures);
    const mismatchedReplay = await submitAgentPayment(
      agentOne.accountId,
      { ...input, customerId: differentCustomer.accountId },
      'shared-agent-key',
    );
    expect(mismatchedReplay.status).toBe(409);
    expect(mismatchedReplay.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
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

  async function createAccounts(
    agentBalance?: string,
  ): Promise<{
    customer: { accountId: string; walletId: string };
    agent: { accountId: string; walletId: string };
  }> {
    const customer = await createTestAccount(prisma, fixtures);
    const agent = await createAccountWithBalance(
      AccountRole.AGENT,
      agentBalance,
    );
    return { customer, agent };
  }

  async function createAccountWithBalance(
    role: AccountRole,
    balance?: string,
  ): Promise<{ accountId: string; walletId: string }> {
    const account = await createTestAccount(prisma, fixtures, role);
    if (balance) {
      await createTestLedgerEntry(
        prisma,
        fixtures,
        account.walletId,
        balance,
      );
    }
    return account;
  }

  async function createBillerService(supportsLiveInquiry: boolean): Promise<{
    billerId: string;
    serviceId: string;
  }> {
    const biller = await prisma.biller.create({
      data: {
        name: `Agent payment biller ${randomUUID()}`,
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
    return {
      billerId: biller.id,
      serviceId: service.id,
    };
  }

  async function createInquiry(
    customerId: string,
    billerServiceId: string,
    amount = BILL_AMOUNT,
  ): Promise<string> {
    const inquiry = await prisma.inquiry.create({
      data: {
        customerId,
        billerServiceId,
        billInput: BILL_INPUT,
        amountDue: amount,
        fee: '2.50',
        total: new Decimal(amount).plus('2.50').toFixed(2),
      },
    });
    fixtures.inquiryIds.add(inquiry.id);
    return inquiry.id;
  }

  function submitAgentPayment(
    agentId: string,
    input: Record<string, unknown>,
    idempotencyKey: string,
  ) {
    return request(app.getHttpServer())
      .post('/agent/payments')
      .set('X-Account-Id', agentId)
      .set('Idempotency-Key', idempotencyKey)
      .send(input);
  }

  async function expectCommissionCount(
    paymentId: string,
    count: number,
  ): Promise<void> {
    await expect(
      prisma.ledgerEntry.count({
        where: {
          paymentId,
          type: LedgerEntryType.COMMISSION,
        },
      }),
    ).resolves.toBe(count);
  }

  function eventRecipients(type: PaymentEvent['type']): string[] {
    return publishedEvents
      .filter((event) => event.type === type)
      .map((event) => event.payload.accountId);
  }
});

async function invokeCompletePayment(
  flow: PaymentFlowService,
  paymentId: string,
  now: Date,
): Promise<void> {
  await flow.completePayment(paymentId, now);
}

function flushEvents(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
