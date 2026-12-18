import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  BillerCallbackOutcome,
  BillerProtocol,
  FeeType,
  HoldStatus,
  LedgerEntryType,
  PaymentState,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { WalletService } from '../accounts-wallet';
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

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createTopUpNetServer } = require('../../../mock-billers/topupnet');

const INITIAL_BALANCE = '1000.00';
const TOPUP_AMOUNT = '100.00';
const EXPECTED_FEE = '1.50';
const EXPECTED_TOTAL = '101.50';

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

const ENV_KEYS = [
  'TOPUPNET_BASE_URL',
  'TOPUPNET_CALLBACK_URL',
] as const;

type TestEnvironment = Partial<Record<(typeof ENV_KEYS)[number], string>>;

function saveEnvironment(): TestEnvironment {
  return Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as TestEnvironment;
}

function restoreEnvironment(original: TestEnvironment): void {
  for (const key of ENV_KEYS) {
    const value = original[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

function listenServer(server: http.Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

describe('TopUpNet Hard Case #6 (MySQL + real TopUpNet mock)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallet: WalletService;
  let configuration: ConfigurationService;

  let topUpNetServer: http.Server;
  let topUpNetBaseUrl: string;

  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();

  const originalEnvironment = saveEnvironment();

  jest.setTimeout(60_000);

  beforeAll(async () => {
    const topUpNet = createTopUpNetServer({
      callbackDelayMs: 500,
      callbackOutcome: 'COMPLETED',
      duplicateCallback: true,
    });

    topUpNetServer = topUpNet.server;
    topUpNetBaseUrl = await listenServer(topUpNetServer);

    process.env.TOPUPNET_BASE_URL = topUpNetBaseUrl;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_OBSERVER)
      .useValue({ handle: jest.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleRef.createNestApplication();
    await app.listen(0, '127.0.0.1');

    const appAddress = app.getHttpServer().address() as AddressInfo;
    process.env.TOPUPNET_CALLBACK_URL =
      `http://127.0.0.1:${appAddress.port}/callbacks/topupnet`;

    prisma = app.get(PrismaService);
    wallet = app.get(WalletService);
    configuration = app.get(ConfigurationService);
  });

  beforeEach(async () => {
    fixtures = createFixtureScope();
    savedSettings = new Map<string, SavedSetting | null>();

    const admin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );

    await setConfigurationValues(admin.accountId);
  });

  afterEach(async () => {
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
        where: {
          customerId: { in: [...fixtures.accountIds] },
        },
        select: { id: true },
      });

      for (const payment of payments) {
        fixtures.paymentIds.add(payment.id);
      }
    }

    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app?.close();
    await closeServer(topUpNetServer);
    restoreEnvironment(originalEnvironment);
  });

  it('Hard Case #6: applies the first callback once and ignores the duplicate event', async () => {
    const customer = await createCustomerWithBalance();
    const billerServiceId = await createMobileBillerService();

    const response = await request(app.getHttpServer())
      .post('/payments')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', `hardcase-6-${randomUUID()}`)
      .send({
        billerServiceId,
        amount: TOPUP_AMOUNT,
        billInput: { phoneNumber: '01012345678' },
      });

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.SENT_TO_BILLER);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });

    expect(payment.state).toBe(PaymentState.SENT_TO_BILLER);

    const holdBeforeCallback = await prisma.hold.findUniqueOrThrow({
      where: { paymentId: payment.id },
    });

    expect(holdBeforeCallback.status).toBe(HoldStatus.ACTIVE);
    expect(holdBeforeCallback.amount.toFixed(2)).toBe(EXPECTED_TOTAL);

    const callbacks = await waitForTwoCallbacks(payment.id);

    expect(callbacks).toHaveLength(2);
    expect(callbacks[0].result).toBe(callbacks[1].result);
    expect(callbacks[0].paymentReference).toBe(payment.reference);
    expect(callbacks[1].paymentReference).toBe(payment.reference);

    const appliedCallback = callbacks.find(
      (callback) => callback.outcome === BillerCallbackOutcome.APPLIED,
    );

    const ignoredCallback = callbacks.find(
      (callback) => callback.outcome === BillerCallbackOutcome.IGNORED,
    );

    expect(appliedCallback).toBeDefined();
    expect(ignoredCallback).toBeDefined();
    expect(ignoredCallback?.ignoreReason).toBe('Duplicate eventId');

    const completedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });

    expect(completedPayment.state).toBe(PaymentState.COMPLETED);

    const holdAfterCallback = await prisma.hold.findUniqueOrThrow({
      where: { paymentId: payment.id },
    });

    expect(holdAfterCallback.status).toBe(HoldStatus.CHARGED);
    expect(holdAfterCallback.amount.toFixed(2)).toBe(EXPECTED_TOTAL);

    const entries = await prisma.ledgerEntry.findMany({
      where: { paymentId: payment.id },
      select: { type: true, amount: true },
    });

    const holdEntries = entries.filter(
      (entry) => entry.type === LedgerEntryType.HOLD,
    );

    const finalChargeEntries = entries.filter(
      (entry) => entry.type === LedgerEntryType.FINAL_CHARGE,
    );

    const feeIncomeEntries = entries.filter(
      (entry) => entry.type === LedgerEntryType.FEE_INCOME,
    );

    expect(holdEntries).toHaveLength(1);
    expect(finalChargeEntries).toHaveLength(1);
    expect(feeIncomeEntries).toHaveLength(1);

    expect(holdEntries[0].amount.toFixed(2)).toBe(EXPECTED_TOTAL);
    expect(finalChargeEntries[0].amount.toFixed(2)).toBe(EXPECTED_TOTAL);
    expect(feeIncomeEntries[0].amount.toFixed(2)).toBe(EXPECTED_FEE);

    const transitions = await prisma.paymentTransition.findMany({
      where: {
        paymentId: payment.id,
        toState: PaymentState.COMPLETED,
      },
    });

    expect(transitions).toHaveLength(1);

    const finalBalance = await wallet.getBalance(customer.accountId);

    expect(finalBalance.ledgerBalance.toFixed(2)).toBe('898.50');
    expect(finalBalance.heldAmount.toFixed(2)).toBe('0.00');
    expect(finalBalance.availableBalance.toFixed(2)).toBe('898.50');

    await expect(
      prisma.ledgerEntry.count({
        where: {
          paymentId: payment.id,
          type: LedgerEntryType.FINAL_CHARGE,
        },
      }),
    ).resolves.toBe(1);

    await expect(
      prisma.ledgerEntry.count({
        where: {
          paymentId: payment.id,
          type: LedgerEntryType.FEE_INCOME,
        },
      }),
    ).resolves.toBe(1);

    await expect(
      prisma.paymentTransition.count({
        where: {
          paymentId: payment.id,
          toState: PaymentState.COMPLETED,
        },
      }),
    ).resolves.toBe(1);
  });

  async function waitForTwoCallbacks(paymentId: string) {
    const deadline = Date.now() + 15_000;

    while (Date.now() < deadline) {
      const callbacks = await prisma.billerCallback.findMany({
        where: { paymentId },
        orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      });

      if (callbacks.length >= 2) {
        return callbacks;
      }

      await delay(50);
    }

    const callbacks = await prisma.billerCallback.findMany({
      where: { paymentId },
    });

    throw new Error(
      `Timed out waiting for duplicate TopUpNet callbacks; received ${callbacks.length} callback(s)`,
    );
  }

  async function setConfigurationValues(adminAccountId: string): Promise<void> {
    const values: Array<[string, string]> = [
      [CONFIGURATION_KEYS.dailyLimits.basic, '5000.00'],
      [CONFIGURATION_KEYS.dailyLimits.verified, '30000.00'],
      [CONFIGURATION_KEYS.paymentAmount.min, '5.00'],
      [CONFIGURATION_KEYS.paymentAmount.max, '10000.00'],
      [CONFIGURATION_KEYS.velocity.maxPayments, '5'],
      [CONFIGURATION_KEYS.velocity.windowSeconds, '60'],
      [CONFIGURATION_KEYS.velocity.blockMinutes, '10'],
      [CONFIGURATION_KEYS.biller.timeoutSeconds, '10'],
      [CONFIGURATION_KEYS.biller.topUpNetTransportTimeoutSeconds, '60'],
      [CONFIGURATION_KEYS.fees.electricityFixed, '2.50'],
      [CONFIGURATION_KEYS.fees.waterFixed, '2.50'],
      [CONFIGURATION_KEYS.fees.mobileRatePercent, '1.5'],
      [CONFIGURATION_KEYS.fees.mobileMinimum, '1.00'],
      [CONFIGURATION_KEYS.fees.internetThreshold, '200.00'],
      [CONFIGURATION_KEYS.fees.internetUpToThreshold, '2.00'],
      [CONFIGURATION_KEYS.fees.internetAboveThreshold, '4.00'],
      [CONFIGURATION_KEYS.system.timeZone, 'Africa/Cairo'],
      [CONFIGURATION_KEYS.notification.retryCount, '3'],
      [CONFIGURATION_KEYS.notification.retryDelaysMinutes, '[1,5,15]'],
      [CONFIGURATION_KEYS.payment.unknownRetryDelaysMinutes, '[1,5,15]'],
      [CONFIGURATION_KEYS.system.feeIncomeAccountId, adminAccountId],
    ];

    for (const [key, value] of values) {
      await setConfiguration(key, value, adminAccountId);
    }
  }

  async function setConfiguration(
    key: string,
    value: string,
    updatedBy: string,
  ): Promise<void> {
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: {
        value: true,
        updatedBy: true,
        updatedAt: true,
      },
    });

    if (!savedSettings.has(key)) {
      savedSettings.set(key, existing);
    }

    if (existing) {
      await prisma.configurationSetting.update({
        where: { key },
        data: {
          value,
          updatedBy,
          updatedAt: new Date(),
        },
      });
    } else {
      const created = await prisma.configurationSetting.create({
        data: {
          key,
          value,
          updatedBy,
          updatedAt: new Date(),
        },
      });

      fixtures.configurationSettingIds.add(created.id);
    }

    configuration.invalidate(key);
  }

  async function createCustomerWithBalance(): Promise<{
    accountId: string;
    walletId: string;
  }> {
    const customer = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.CUSTOMER,
    );

    await createTestLedgerEntry(
      prisma,
      fixtures,
      customer.walletId,
      INITIAL_BALANCE,
    );

    return customer;
  }

  async function createMobileBillerService(): Promise<string> {
    const biller = await prisma.biller.create({
      data: {
        name: `TopUpNet hard case biller ${randomUUID()}`,
        protocol: BillerProtocol.REST_JSON_ASYNC,
        active: true,
        supportsLiveInquiry: false,
        supportsStatusQuery: false,
        isAsynchronous: true,
      },
    });

    fixtures.billerIds.add(biller.id);

    const service = await prisma.billerService.create({
      data: {
        billerId: biller.id,
        name: 'mobile',
        requiredFields: {},
        minAmount: '5.00',
        maxAmount: '10000.00',
        feeType: FeeType.PERCENTAGE,
        active: true,
      },
    });

    fixtures.billerServiceIds.add(service.id);
    return service.id;
  }
});
