import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createFixtureScope,
  createTestAccount,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { lockPayerWallet } from './transaction';

describe('Accounts-wallet transaction contract (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let fixtures = createFixtureScope();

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
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('locks and returns the payer wallet within the caller transaction', async () => {
    const account = await createTestAccount(prisma, fixtures);

    const lockedWallet = await prisma.$transaction((transaction) =>
      lockPayerWallet(account.accountId, transaction),
    );

    expect(lockedWallet).toMatchObject({
      id: account.walletId,
      accountId: account.accountId,
    });
  });
});
