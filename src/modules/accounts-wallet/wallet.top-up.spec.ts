import { AccountRole, TopUpMethod } from '@prisma/client';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { LedgerRepository } from './ledger.repository';
import { WalletService } from './wallet.service';

describe('WalletService top-up validation', () => {
  it('rejects zero and negative Decimal amounts before opening a transaction', async () => {
    const transaction = jest.fn();
    const moduleRef = await Test.createTestingModule({
      providers: [
        WalletService,
        LedgerRepository,
        { provide: PrismaService, useValue: { $transaction: transaction } },
      ],
    }).compile();
    const service = moduleRef.get(WalletService);

    for (const amount of [new Decimal('0.00'), new Decimal('-0.01')]) {
      await expect(
        service.topUp({
          actorAccountId: 'account-id',
          amount,
          method: TopUpMethod.SIMULATED_CARD,
          idempotencyKey: 'validation-key',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_TOP_UP_AMOUNT' });
    }

    expect(transaction).not.toHaveBeenCalled();
    await moduleRef.close();
  });

  it('rejects non-agent cash top-ups with a forbidden domain error', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WalletService,
        LedgerRepository,
        {
          provide: PrismaService,
          useValue: {
            $transaction: jest.fn(async () => {
              throw new Error('transaction should not be opened');
            }),
          },
        },
      ],
    }).compile();
    const service = moduleRef.get(WalletService);

    await expect(
      service.topUp({
        actorAccountId: 'customer-id',
        targetAccountId: 'target-customer-id',
        amount: new Decimal('500.00'),
        method: TopUpMethod.AGENT_CASH,
        idempotencyKey: 'cash-key',
      }),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      statusCode: 403,
    });

    await moduleRef.close();
  });
});
