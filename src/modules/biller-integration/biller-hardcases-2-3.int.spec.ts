import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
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
const { createElectroCoServer } = require('../../../mock-billers/electroco');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createAquaCoServer } = require('../../../mock-billers/aquaco');

const INITIAL_BALANCE = '1000.00';
const ELECTRICITY_AMOUNT = '350.00';
const WATER_AMOUNT = '200.00';

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

const ENV_KEYS = [
  'ELECTROCO_BASE_URL',
  'AQUACO_BASE_URL',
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

describe('Biller hard cases #2 and #3 (MySQL + real mock billers)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let wallet: WalletService;
  let configuration: ConfigurationService;

  let electroCoServer: http.Server;
  let aquaCoServer: http.Server;

  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();

  const originalEnvironment = saveEnvironment();

  jest.setTimeout(60_000);

  beforeAll(async () => {
    // Hard Case #2: ElectroCo responds after the configured 10-second timeout.
    const electroCo = createElectroCoServer({ delayMs: 12_000 });
    electroCoServer = electroCo.server;

    const aquaCo = createAquaCoServer({
      minDelayMs: 0,
      maxDelayMs: 0,
      errorCode: '',
    });
    aquaCoServer = aquaCo.server;

    const [electroCoUrl, aquaCoUrl] = await Promise.all([
      listenServer(electroCoServer),
      listenServer(aquaCoServer),
    ]);

    process.env.ELECTROCO_BASE_URL = electroCoUrl;
    process.env.AQUACO_BASE_URL = aquaCoUrl;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_OBSERVER)
      .useValue({ handle: jest.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();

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

    await Promise.all([
      closeServer(electroCoServer),
      closeServer(aquaCoServer),
    ]);

    restoreEnvironment(originalEnvironment);
  });

  it('Hard Case #2: keeps the full payment hold when ElectroCo responds after 12 seconds', async () => {
    const customer = await createCustomerWithBalance();
    const billerServiceId = await createBillerService({
      protocol: BillerProtocol.REST_JSON,
      serviceName: 'electricity',
    });

    const response = await sendPayment(
      customer.accountId,
      {
        billerServiceId,
        amount: ELECTRICITY_AMOUNT,
        billInput: { meterNumber: 'MTR-HARDCASE-2' },
      },
      `hardcase-2-${randomUUID()}`,
    );

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.UNKNOWN);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });

    expect(payment.state).toBe(PaymentState.UNKNOWN);
    expect(payment.amount.toFixed(2)).toBe('350.00');
    expect(payment.fee.toFixed(2)).toBe('2.50');
    expect(payment.total.toFixed(2)).toBe('352.50');

    const hold = await prisma.hold.findUniqueOrThrow({
      where: { paymentId: payment.id },
    });

    expect(hold.status).toBe(HoldStatus.ACTIVE);
    expect(hold.amount.toFixed(2)).toBe('352.50');

    const entries = await prisma.ledgerEntry.findMany({
      where: { paymentId: payment.id },
      select: { type: true, amount: true },
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe(LedgerEntryType.HOLD);
    expect(entries[0].amount.toFixed(2)).toBe('352.50');

    const balanceWhileUnknown = await wallet.getBalance(
      customer.accountId,
    );

    expect(balanceWhileUnknown.ledgerBalance.toFixed(2)).toBe('1000.00');
    expect(balanceWhileUnknown.heldAmount.toFixed(2)).toBe('352.50');
    expect(balanceWhileUnknown.availableBalance.toFixed(2)).toBe('647.50');

    await delay(2_500);

    const paymentAfterLateResponse =
      await prisma.payment.findUniqueOrThrow({
        where: { id: payment.id },
      });

    expect(paymentAfterLateResponse.state).toBe(PaymentState.UNKNOWN);

    const holdAfterLateResponse =
      await prisma.hold.findUniqueOrThrow({
        where: { paymentId: payment.id },
      });

    expect(holdAfterLateResponse.status).toBe(HoldStatus.ACTIVE);

    const balanceAfterLateResponse = await wallet.getBalance(
      customer.accountId,
    );

    expect(balanceAfterLateResponse.heldAmount.toFixed(2)).toBe('352.50');
    expect(balanceAfterLateResponse.availableBalance.toFixed(2)).toBe(
      '647.50',
    );

    const entriesAfterLateResponse =
      await prisma.ledgerEntry.findMany({
        where: { paymentId: payment.id },
        select: { type: true },
      });

    expect(entriesAfterLateResponse.map((entry) => entry.type)).toEqual([
      LedgerEntryType.HOLD,
    ]);
  });

  it('Hard Case #3: refunds an AquaCo-refused payment and releases the full hold', async () => {
    const customer = await createCustomerWithBalance();
    const billerServiceId = await createBillerService({
      protocol: BillerProtocol.SOAP_XML,
      serviceName: 'water',
    });

    const response = await sendPayment(
      customer.accountId,
      {
        billerServiceId,
        amount: WATER_AMOUNT,
        billInput: { waterAccountNumber: 'PAYMENT_REFUSED' },
      },
      `hardcase-3-${randomUUID()}`,
    );

    expect(response.status).toBe(201);
    expect(response.body.state).toBe(PaymentState.REFUNDED);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { reference: response.body.reference },
    });

    expect(payment.state).toBe(PaymentState.REFUNDED);
    expect(payment.amount.toFixed(2)).toBe('200.00');
    expect(payment.fee.toFixed(2)).toBe('2.50');
    expect(payment.total.toFixed(2)).toBe('202.50');
    expect(payment.failureReason).toContain('Payment refused by AquaCo');

    const hold = await prisma.hold.findUniqueOrThrow({
      where: { paymentId: payment.id },
    });

    expect(hold.status).toBe(HoldStatus.RELEASED);
    expect(hold.amount.toFixed(2)).toBe('202.50');

    const entries = await prisma.ledgerEntry.findMany({
      where: { paymentId: payment.id },
      select: { type: true, amount: true },
    });

    expect(entries.map((entry) => entry.type).sort()).toEqual(
      [LedgerEntryType.HOLD, LedgerEntryType.RELEASE].sort(),
    );

    for (const entry of entries) {
      expect(entry.amount.toFixed(2)).toBe('202.50');
    }

    expect(
      entries.some((entry) => entry.type === LedgerEntryType.FINAL_CHARGE),
    ).toBe(false);

    expect(
      entries.some((entry) => entry.type === LedgerEntryType.FEE_INCOME),
    ).toBe(false);

    const transitions = await prisma.paymentTransition.findMany({
      where: { paymentId: payment.id },
      select: { toState: true },
    });

    expect(transitions.map((transition) => transition.toState)).toEqual(
      expect.arrayContaining([
        PaymentState.FAILED,
        PaymentState.REFUNDED,
      ]),
    );

    const finalBalance = await wallet.getBalance(customer.accountId);

    expect(finalBalance.ledgerBalance.toFixed(2)).toBe('1000.00');
    expect(finalBalance.heldAmount.toFixed(2)).toBe('0.00');
    expect(finalBalance.availableBalance.toFixed(2)).toBe('1000.00');
  });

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

  async function createBillerService(options: {
    protocol: BillerProtocol;
    serviceName: string;
  }): Promise<string> {
    const biller = await prisma.biller.create({
      data: {
        name: `Hard case biller ${randomUUID()}`,
        protocol: options.protocol,
        active: true,
        supportsLiveInquiry: false,
        supportsStatusQuery: true,
        isAsynchronous: false,
      },
    });

    fixtures.billerIds.add(biller.id);

    const service = await prisma.billerService.create({
      data: {
        billerId: biller.id,
        name: options.serviceName,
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

  function sendPayment(
    customerId: string,
    input: Record<string, unknown>,
    idempotencyKey: string,
  ) {
    return request(app.getHttpServer())
      .post('/payments')
      .set('X-Account-Id', customerId)
      .set('Idempotency-Key', idempotencyKey)
      .send(input);
  }
});
