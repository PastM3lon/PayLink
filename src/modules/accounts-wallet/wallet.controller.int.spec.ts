import { INestApplication } from '@nestjs/common';
import {
  AuditActorType,
  LedgerEntryType,
} from '@prisma/client';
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
  createTestPayment,
} from '../../test-utils/paylink.fixtures';
import { WalletService } from './wallet.service';

describe('Wallet endpoints (MySQL)', () => {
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

  async function createHeldPayment(): Promise<{
    accountId: string;
    walletId: string;
  }> {
    const account = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('1000.00'),
    );
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      account.accountId,
      new Decimal('352.50'),
    );
    await walletService.placeHold({
      accountId: account.accountId,
      paymentId,
      idempotencyKey: 'wallet-endpoint-hold',
      amount: new Decimal('352.50'),
    });
    return account;
  }

  it('returns the ledger-derived available and held balances (US-03 AC-1)', async () => {
    const account = await createHeldPayment();

    const response = await request(app.getHttpServer())
      .get('/wallet')
      .set('X-Account-Id', account.accountId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      availableBalance: '647.50',
      heldBalance: '352.50',
    });
  });

  it('lists every wallet ledger entry with pagination (US-03 AC-2)', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const firstEntryId = await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('100.00'),
    );
    const secondEntry = await walletService.credit(
      account.walletId,
      new Decimal('2.50'),
      LedgerEntryType.FEE_INCOME,
      'Test fee credit',
      { actorType: AuditActorType.ACCOUNT, actorId: account.accountId },
    );
    fixtures.ledgerEntryIds.add(secondEntry.id);
    const audit = await prisma.auditRecord.findFirstOrThrow({
      where: { subjectType: 'wallet', subjectId: account.walletId },
    });
    fixtures.auditRecordIds.add(audit.id);

    const firstPage = await request(app.getHttpServer())
      .get('/wallet/transactions?page=1&limit=1')
      .set('X-Account-Id', account.accountId);
    const secondPage = await request(app.getHttpServer())
      .get('/wallet/transactions?page=2&limit=1')
      .set('X-Account-Id', account.accountId);

    expect(firstPage.status).toBe(200);
    expect(firstPage.body).toMatchObject({
      page: 1,
      limit: 1,
      total: 2,
      totalPages: 2,
      entries: [expect.objectContaining({ id: expect.any(String), amount: expect.any(String) })],
    });
    expect(secondPage.status).toBe(200);
    expect(secondPage.body).toMatchObject({
      page: 2,
      limit: 1,
      total: 2,
      totalPages: 2,
      entries: [expect.objectContaining({ id: expect.any(String), amount: expect.any(String) })],
    });

    const listedIds = [
      firstPage.body.entries[0].id,
      secondPage.body.entries[0].id,
    ];
    expect(listedIds).toEqual(expect.arrayContaining([firstEntryId, secondEntry.id]));
  });

  it('allows a blocked customer to read balances and transaction history (US-21 AC-8)', async () => {
    const account = await createHeldPayment();
    await prisma.account.update({
      where: { id: account.accountId },
      data: { blocked: true, blockReason: 'Test block' },
    });

    const balanceResponse = await request(app.getHttpServer())
      .get('/wallet')
      .set('X-Account-Id', account.accountId);
    const transactionsResponse = await request(app.getHttpServer())
      .get('/wallet/transactions')
      .set('X-Account-Id', account.accountId);

    expect(balanceResponse.status).toBe(200);
    expect(transactionsResponse.status).toBe(200);
    expect(transactionsResponse.body.entries).toHaveLength(2);
    expect(transactionsResponse.body.entries.map(
      (entry: { type: LedgerEntryType }) => entry.type,
    )).toEqual(expect.arrayContaining([LedgerEntryType.TOP_UP, LedgerEntryType.HOLD]));
  });
});
