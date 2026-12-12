import { INestApplication } from '@nestjs/common';
import { AccountRole, TopUpMethod } from '@prisma/client';
import Decimal from 'decimal.js';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
} from '../../test-utils/paylink.fixtures';
import { WalletService } from './wallet.service';

describe('POST /wallet/top-ups (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let walletService: WalletService;
  let fixtures = createFixtureScope();

  jest.setTimeout(60_000);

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

  function registerTopUpResult(result: { topUpId: string; ledgerEntryId: string }): void {
    fixtures.topUpIds.add(result.topUpId);
    fixtures.ledgerEntryIds.add(result.ledgerEntryId);
  }

  it('tops up by simulated card and returns the created ledger-backed result (US-04 AC-1)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-card-top-up')
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      topUpId: expect.any(String),
      ledgerEntryId: expect.any(String),
      walletId: customer.walletId,
      amount: '200.00',
      method: TopUpMethod.SIMULATED_CARD,
    });
    const result = response.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    const balance = await walletService.getBalance(customer.accountId);
    expect(balance.availableBalance.toFixed(2)).toBe('200.00');
  });

  it.each(['0.00', '-1.00'])(
    'rejects a non-positive amount %s with the shared error shape (US-04 AC-3)',
    async (amount) => {
      const customer = await createTestAccount(prisma, fixtures);
      const response = await request(app.getHttpServer())
        .post('/wallet/top-ups')
        .set('X-Account-Id', customer.accountId)
        .set('Idempotency-Key', `invalid-${amount}`)
        .send({ amount, method: TopUpMethod.SIMULATED_CARD });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: 'INVALID_TOP_UP_AMOUNT',
        message: expect.any(String),
        details: null,
      });
      await expect(
        prisma.topUp.count({ where: { walletId: customer.walletId } }),
      ).resolves.toBe(0);
    },
  );

  it('adds fractional decimal amounts exactly (US-04 AC-4)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      customer.walletId,
      new Decimal('10.10'),
    );
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-exact-decimals')
      .send({ amount: '0.20', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(201);
    const result = response.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    const balance = await walletService.getBalance(customer.accountId);
    expect(balance.availableBalance.toFixed(2)).toBe('10.30');
  });

  it('accepts a positive amount beyond payment limits (US-04 AC-5)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-no-top-up-cap')
      .send({ amount: '100000.00', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(201);
    expect(response.body.amount).toBe('100000.00');
    const result = response.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    await expect(
      walletService.getBalance(customer.accountId),
    ).resolves.toMatchObject({
      availableBalance: new Decimal('100000.00'),
    });
  });

  it('replays the same request and rejects a different payload for the key (US-04 AC-6, AC-8)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const first = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-replay-key')
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });
    const replay = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-replay-key')
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });
    const mismatch = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-replay-key')
      .send({ amount: '201.00', method: TopUpMethod.SIMULATED_CARD });

    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.body.topUpId).toBe(first.body.topUpId);
    expect(mismatch.status).toBe(409);
    expect(mismatch.body).toEqual({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: expect.any(String),
      details: { idempotencyKey: 'http-replay-key' },
    });
    const result = first.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    await expect(
      prisma.topUp.count({ where: { walletId: customer.walletId } }),
    ).resolves.toBe(1);
    await expect(
      walletService.getBalance(customer.accountId),
    ).resolves.toMatchObject({
      availableBalance: new Decimal('200.00'),
    });
  });

  it('rejects a reused idempotency key with a different top-up method', async () => {
    const agent = await createTestAccount(prisma, fixtures, AccountRole.AGENT);
    const customer = await createTestAccount(prisma, fixtures);
    const first = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', agent.accountId)
      .set('Idempotency-Key', 'http-method-mismatch')
      .send({
        amount: '200.00',
        method: TopUpMethod.AGENT_CASH,
        targetAccountId: customer.accountId,
      });
    const mismatch = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', agent.accountId)
      .set('Idempotency-Key', 'http-method-mismatch')
      .send({
        amount: '200.00',
        method: TopUpMethod.SIMULATED_CARD,
        targetAccountId: customer.accountId,
      });

    expect(first.status).toBe(201);
    expect(mismatch.status).toBe(409);
    expect(mismatch.body).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: expect.any(String),
      details: { idempotencyKey: 'http-method-mismatch' },
    });
    const result = first.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    await expect(
      prisma.topUp.count({ where: { walletId: customer.walletId } }),
    ).resolves.toBe(1);
  });

  it('requires an Idempotency-Key header (US-04 AC-7)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: 'MISSING_IDEMPOTENCY_KEY',
      message: expect.any(String),
      details: null,
    });
    await expect(
      prisma.topUp.count({ where: { walletId: customer.walletId } }),
    ).resolves.toBe(0);
  });

  it('allows an agent cash top-up and leaves the agent wallet unchanged (US-04 AC-2)', async () => {
    const agent = await createTestAccount(prisma, fixtures, AccountRole.AGENT);
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      agent.walletId,
      new Decimal('25.00'),
    );
    const agentBalanceBefore = await walletService.getBalance(agent.accountId);
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', agent.accountId)
      .set('Idempotency-Key', 'http-agent-cash')
      .send({
        amount: '500.00',
        method: TopUpMethod.AGENT_CASH,
        targetAccountId: customer.accountId,
      });

    expect(response.status).toBe(201);
    const result = response.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    const record = await prisma.topUp.findUniqueOrThrow({
      where: { id: result.topUpId },
    });
    const entry = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: result.ledgerEntryId },
    });
    const agentBalanceAfter = await walletService.getBalance(agent.accountId);
    const customerBalance = await walletService.getBalance(customer.accountId);

    expect(record.agentId).toBe(agent.accountId);
    expect(entry.agentId).toBe(agent.accountId);
    expect(entry.walletId).toBe(customer.walletId);
    expect(agentBalanceAfter.availableBalance.eq(agentBalanceBefore.availableBalance))
      .toBe(true);
    expect(customerBalance.availableBalance.toFixed(2)).toBe('500.00');
  });

  it('returns 403 when a customer requests AGENT_CASH', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'http-forbidden-agent-cash')
      .send({
        amount: '500.00',
        method: TopUpMethod.AGENT_CASH,
        targetAccountId: customer.accountId,
      });

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      code: 'FORBIDDEN',
      message: expect.any(String),
      details: null,
    });
  });

  it('allows a blocked account to top up while retaining identity and role checks (US-21 AC-9)', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    await prisma.account.update({
      where: { id: customer.accountId },
      data: { blocked: true, blockReason: 'Test block' },
    });
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', customer.accountId)
      .set('Idempotency-Key', 'blocked-customer-top-up')
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(201);
    const result = response.body as { topUpId: string; ledgerEntryId: string };
    registerTopUpResult(result);
    const balance = await walletService.getBalance(customer.accountId);
    expect(balance.availableBalance.toFixed(2)).toBe('200.00');
  });

  it('rejects unknown identities with the shared 401 response', async () => {
    const response = await request(app.getHttpServer())
      .post('/wallet/top-ups')
      .set('X-Account-Id', '00000000-0000-4000-8000-000000000000')
      .set('Idempotency-Key', 'unknown-identity')
      .send({ amount: '200.00', method: TopUpMethod.SIMULATED_CARD });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      code: 'UNAUTHENTICATED',
      message: expect.any(String),
      details: null,
    });
  });
});
