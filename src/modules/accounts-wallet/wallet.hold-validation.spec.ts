import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLog } from '../audit/audit-log';
import { ConfigurationService } from '../configuration/configuration.service';
import { LedgerRepository } from './ledger.repository';
import { WalletService } from './wallet.service';

describe('Wallet hold input validation', () => {
  it('rejects non-positive hold amounts before accessing the database', async () => {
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

    await expect(
      service.placeHold({
        accountId: 'account-id',
        paymentId: 'payment-id',
        idempotencyKey: 'invalid-amount',
        amount: new Decimal('0.00'),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_HOLD_AMOUNT' });
    expect(transaction).not.toHaveBeenCalled();

    await moduleRef.close();
  });

  it('rejects invalid confirmation fees and commissions before accessing the database', async () => {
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

    await expect(
      service.confirmHold('hold-id', { fee: new Decimal('-0.01') }),
    ).rejects.toMatchObject({ code: 'INVALID_HOLD_CONFIRMATION_AMOUNT' });
    await expect(
      service.confirmHold('hold-id', {
        fee: new Decimal('1.00'),
        commission: new Decimal('1.01'),
      }),
    ).rejects.toMatchObject({ code: 'INVALID_HOLD_CONFIRMATION_AMOUNT' });
    expect(transaction).not.toHaveBeenCalled();

    await moduleRef.close();
  });
});
