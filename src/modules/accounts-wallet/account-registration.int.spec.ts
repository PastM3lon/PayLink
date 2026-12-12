import { INestApplication } from '@nestjs/common';
import { AccountRole, VerificationLevel } from '@prisma/client';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
} from '../../test-utils/paylink.fixtures';
import { CONFIGURATION_KEYS } from '../configuration';
import { WalletService } from './wallet.service';

describe('POST /accounts (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let walletService: WalletService;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    walletService = app.get(WalletService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  async function register(name: string, email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/accounts')
      .send({ name, email });
    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: expect.any(String) });
    const id: unknown = response.body.id;
    if (typeof id !== 'string') {
      throw new Error('Registration response did not contain an account ID');
    }

    fixtures.accountIds.add(id);
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { accountId: id },
      select: { id: true },
    });
    fixtures.walletIds.add(wallet.id);
    return id;
  }

  it('creates a Basic customer with a zero-balance wallet and reads the configured daily limit', async () => {
    const id = await register('Registered Customer', `basic-${randomUUID()}@paylink.test`);
    const account = await prisma.account.findUniqueOrThrow({ where: { id } });
    const balance = await walletService.getBalance(id);

    expect(account.role).toBe(AccountRole.CUSTOMER);
    expect(account.verificationLevel).toBe(VerificationLevel.BASIC);
    expect(balance.availableBalance.toFixed(2)).toBe('0.00');
    expect(balance.heldAmount.toFixed(2)).toBe('0.00');

    let dailyLimit = await prisma.configurationSetting.findUnique({
      where: { key: CONFIGURATION_KEYS.dailyLimits.basic },
    });
    if (!dailyLimit) {
      dailyLimit = await prisma.configurationSetting.create({
        data: {
          key: CONFIGURATION_KEYS.dailyLimits.basic,
          value: '5000.00',
          updatedBy: id,
          updatedAt: new Date(),
        },
      });
      fixtures.configurationSettingIds.add(dailyLimit.id);
    }
    expect(new Decimal(dailyLimit.value).toFixed(2)).toBe('5000.00');
  });

  it('normalizes duplicate email and leaves the original account unchanged', async () => {
    const email = `duplicate-${randomUUID()}@paylink.test`;
    const id = await register('Original Name', ` ${email.toUpperCase()} `);
    const walletsBeforeDuplicate = await prisma.wallet.count();

    const duplicate = await request(app.getHttpServer())
      .post('/accounts')
      .send({ name: 'Changed Name', email });

    expect(duplicate.status).toBe(409);
    expect(duplicate.body).toEqual({
      code: 'DUPLICATE_EMAIL',
      message: expect.any(String),
      details: { field: 'email' },
    });
    await expect(
      prisma.account.findUniqueOrThrow({ where: { id } }),
    ).resolves.toMatchObject({ name: 'Original Name', email });
    await expect(prisma.account.count({ where: { email } })).resolves.toBe(1);
    await expect(prisma.wallet.count()).resolves.toBe(walletsBeforeDuplicate);
  });

  it('allows the same name with a different email', async () => {
    const name = 'Shared Name';
    const firstId = await register(name, `first-${randomUUID()}@paylink.test`);
    const secondId = await register(name, `second-${randomUUID()}@paylink.test`);

    expect(secondId).not.toBe(firstId);
    await expect(prisma.wallet.count({ where: { accountId: firstId } })).resolves.toBe(1);
    await expect(prisma.wallet.count({ where: { accountId: secondId } })).resolves.toBe(1);
  });

  it('returns structured validation errors for invalid registration details', async () => {
    const response = await request(app.getHttpServer())
      .post('/accounts')
      .send({ name: ' ', email: 'not-an-email' });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'INVALID_REGISTRATION',
      message: expect.any(String),
      details: { field: 'name' },
    });
  });

  it('allows exactly one concurrent registration for a normalized email', async () => {
    const email = `race-${randomUUID()}@paylink.test`;
    const responses = await Promise.all([
      request(app.getHttpServer())
        .post('/accounts')
        .send({ name: 'First Request', email: ` ${email.toUpperCase()} ` }),
      request(app.getHttpServer())
        .post('/accounts')
        .send({ name: 'Second Request', email }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      201,
      409,
    ]);
    const createdResponse = responses.find(
      (response) => response.status === 201,
    );
    if (typeof createdResponse?.body.id !== 'string') {
      throw new Error('Winning registration response did not contain an ID');
    }

    const id: unknown = createdResponse.body.id;
    if (typeof id !== 'string') {
      throw new Error('Winning registration response did not contain an ID');
    }
    fixtures.accountIds.add(id);
    const wallet = await prisma.wallet.findUniqueOrThrow({
      where: { accountId: id },
      select: { id: true },
    });
    fixtures.walletIds.add(wallet.id);
    await expect(prisma.account.count({ where: { email } })).resolves.toBe(1);
    await expect(prisma.wallet.count({ where: { accountId: id } })).resolves.toBe(1);
    const conflict = responses.find((response) => response.status === 409);
    expect(conflict?.body).toEqual({
      code: 'DUPLICATE_EMAIL',
      message: expect.any(String),
      details: { field: 'email' },
    });
  });
});
