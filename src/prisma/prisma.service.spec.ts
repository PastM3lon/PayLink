import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { AppModule } from '../app.module';
import { PrismaService } from './prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
} from '../test-utils/paylink.fixtures';

describe('MySQL connection smoke test', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('connects to MySQL and executes a query', async () => {
    const result =
      await prisma.$queryRaw<Array<{ connected: bigint }>>`SELECT 1 AS connected`;

    expect(result).toEqual([{ connected: 1n }]);
  });

  it('creates isolated account, wallet, and Decimal ledger fixtures', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const ledgerEntryId = await createTestLedgerEntry(
      prisma,
      fixtures,
      account.walletId,
      new Decimal('12.34'),
    );
    const ledgerEntry = await prisma.ledgerEntry.findUniqueOrThrow({
      where: { id: ledgerEntryId },
    });

    expect(ledgerEntry.walletId).toBe(account.walletId);
    expect(ledgerEntry.amount.toFixed(2)).toBe('12.34');
  });
});
