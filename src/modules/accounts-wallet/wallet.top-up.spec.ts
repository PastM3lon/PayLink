import { TopUpMethod } from '@prisma/client';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLog } from '../audit/audit-log';
import { ConfigurationService } from '../configuration/configuration.service';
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
        { provide: ConfigurationService, useValue: { get: jest.fn() } },
        { provide: AuditLog, useValue: { record: jest.fn() } },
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
});
