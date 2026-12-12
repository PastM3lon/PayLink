import { INestApplication } from '@nestjs/common';
import {
  AccountRole,
  LedgerEntryType,
  TopUpMethod,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
} from '../../test-utils/paylink.fixtures';
import { TopUpInput } from './wallet.types';
import { WalletService } from './wallet.service';

describe('WalletService top-ups (MySQL)', () => {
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

  async function performTopUp(input: TopUpInput) {
    const result = await walletService.topUp(input);
    fixtures.topUpIds.add(result.topUpId);
    fixtures.ledgerEntryIds.add(result.ledgerEntryId);
    return result;
  }

  it('credits a simulated card top-up through the ledger and audit pipeline', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      customer.walletId,
      new Decimal('100.00'),
    );

    const result = await performTopUp({
      actorAccountId: customer.accountId,
      amount: new Decimal('200.00'),
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: 'card-top-up-happy-path',
    });
    const balance = await walletService.getBalance(customer.accountId);
    const topUp = await prisma.topUp.findUniqueOrThrow({
      where: { id: result.topUpId },
      include: { ledgerEntry: true },
    });
    const audit = await prisma.auditRecord.findFirstOrThrow({
      where: { subjectType: 'top_up', subjectId: result.topUpId },
    });

    expect(balance.availableBalance.toFixed(2)).toBe('300.00');
    expect(topUp.method).toBe(TopUpMethod.SIMULATED_CARD);
    expect(topUp.amount.toFixed(2)).toBe('200.00');
    expect(topUp.ledgerEntry?.type).toBe(LedgerEntryType.TOP_UP);
    expect(topUp.ledgerEntry?.amount.toFixed(2)).toBe('200.00');
    expect(audit.amount?.toFixed(2)).toBe('200.00');
  });

  it('preserves exact Decimal precision when adding a small top-up', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      customer.walletId,
      new Decimal('10.10'),
    );
    await performTopUp({
      actorAccountId: customer.accountId,
      amount: new Decimal('0.20'),
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: 'exact-decimal-top-up',
    });

    const balance = await walletService.getBalance(customer.accountId);
    expect(balance.availableBalance.toFixed(2)).toBe('10.30');
  });

  it.each([new Decimal('0.00'), new Decimal('-0.01')])(
    'rejects non-positive amounts (%s) without writing a top-up',
    async (amount) => {
      const customer = await createTestAccount(prisma, fixtures);

      await expect(
        walletService.topUp({
          actorAccountId: customer.accountId,
          amount,
          method: TopUpMethod.SIMULATED_CARD,
          idempotencyKey: `invalid-${amount.toString()}`,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TOP_UP_AMOUNT' });
      await expect(
        prisma.topUp.count({ where: { walletId: customer.walletId } }),
      ).resolves.toBe(0);
    },
  );

  it('accepts positive top-ups above the payment limit because top-ups have no cap', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const amount = new Decimal('100000.00');

    const result = await performTopUp({
      actorAccountId: customer.accountId,
      amount,
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: 'no-top-up-cap',
    });

    const balance = await walletService.getBalance(customer.accountId);
    expect(result.amount.toFixed(2)).toBe('100000.00');
    expect(balance.availableBalance.toFixed(2)).toBe('100000.00');
  });

  it('replays the original result for the same key and request without duplicate entries', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const input: TopUpInput = {
      actorAccountId: customer.accountId,
      amount: new Decimal('200.00'),
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: 'replay-top-up-key',
    };

    const first = await performTopUp(input);
    const replay = await walletService.topUp(input);

    expect(replay.topUpId).toBe(first.topUpId);
    expect(replay.ledgerEntryId).toBe(first.ledgerEntryId);
    await expect(
      prisma.topUp.count({
        where: { walletId: customer.walletId, idempotencyKey: input.idempotencyKey },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.ledgerEntry.count({ where: { topUpId: first.topUpId } }),
    ).resolves.toBe(1);
    await expect(
      prisma.auditRecord.count({
        where: { subjectType: 'top_up', subjectId: first.topUpId },
      }),
    ).resolves.toBe(1);
  });

  it('rejects reuse of a key with a different amount or method', async () => {
    const agent = await createTestAccount(prisma, fixtures, AccountRole.AGENT);
    const customer = await createTestAccount(prisma, fixtures);
    const input: TopUpInput = {
      actorAccountId: agent.accountId,
      targetAccountId: customer.accountId,
      amount: new Decimal('200.00'),
      method: TopUpMethod.AGENT_CASH,
      idempotencyKey: 'mismatched-top-up-key',
    };
    const first = await performTopUp(input);

    await expect(
      walletService.topUp({ ...input, amount: new Decimal('201.00') }),
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      statusCode: 409,
    });
    await expect(
      walletService.topUp({ ...input, method: TopUpMethod.SIMULATED_CARD }),
    ).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      statusCode: 409,
    });
    await expect(
      prisma.topUp.count({
        where: { walletId: customer.walletId, idempotencyKey: input.idempotencyKey },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.ledgerEntry.count({ where: { topUpId: first.topUpId } }),
    ).resolves.toBe(1);
  });

  it('handles concurrent identical requests by returning one persisted top-up result', async () => {
    const customer = await createTestAccount(prisma, fixtures);
    const input: TopUpInput = {
      actorAccountId: customer.accountId,
      amount: new Decimal('200.00'),
      method: TopUpMethod.SIMULATED_CARD,
      idempotencyKey: 'concurrent-top-up-key',
    };

    const results = await Promise.all(
      Array.from({ length: 8 }, () => walletService.topUp(input)),
    );
    const uniqueTopUpIds = new Set(results.map((result) => result.topUpId));

    fixtures.topUpIds.add(results[0].topUpId);
    fixtures.ledgerEntryIds.add(results[0].ledgerEntryId);
    expect(uniqueTopUpIds.size).toBe(1);
    await expect(
      prisma.topUp.count({
        where: { walletId: customer.walletId, idempotencyKey: input.idempotencyKey },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.ledgerEntry.count({ where: { topUpId: results[0].topUpId } }),
    ).resolves.toBe(1);
  });

  it('records agent cash metadata without changing the agent wallet', async () => {
    const agent = await createTestAccount(prisma, fixtures, AccountRole.AGENT);
    const customer = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      agent.walletId,
      new Decimal('25.00'),
    );
    const before = await walletService.getBalance(agent.accountId);

    const result = await performTopUp({
      actorAccountId: agent.accountId,
      targetAccountId: customer.accountId,
      amount: new Decimal('500.00'),
      method: TopUpMethod.AGENT_CASH,
      idempotencyKey: 'agent-cash-top-up',
    });
    const topUp = await prisma.topUp.findUniqueOrThrow({
      where: { id: result.topUpId },
    });
    const entry = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: result.ledgerEntryId },
    });
    const after = await walletService.getBalance(agent.accountId);
    const customerBalance = await walletService.getBalance(customer.accountId);

    expect(topUp.agentId).toBe(agent.accountId);
    expect(entry.agentId).toBe(agent.accountId);
    expect(entry.walletId).toBe(customer.walletId);
    expect(after.availableBalance.eq(before.availableBalance)).toBe(true);
    expect(customerBalance.availableBalance.toFixed(2)).toBe('500.00');
  });

  it('refuses AGENT_CASH when the actor is not an agent', async () => {
    const customer = await createTestAccount(prisma, fixtures);

    await expect(
      walletService.topUp({
        actorAccountId: customer.accountId,
        targetAccountId: customer.accountId,
        amount: new Decimal('500.00'),
        method: TopUpMethod.AGENT_CASH,
        idempotencyKey: 'customer-cash-top-up',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });

  it('requires an idempotency key before creating a top-up', async () => {
    const customer = await createTestAccount(prisma, fixtures);

    await expect(
      walletService.topUp({
        actorAccountId: customer.accountId,
        amount: new Decimal('200.00'),
        method: TopUpMethod.SIMULATED_CARD,
        idempotencyKey: '',
      }),
    ).rejects.toMatchObject({ code: 'MISSING_IDEMPOTENCY_KEY' });
    await expect(
      prisma.topUp.count({ where: { walletId: customer.walletId } }),
    ).resolves.toBe(0);
  });
});
