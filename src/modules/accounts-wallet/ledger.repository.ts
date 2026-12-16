import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { LedgerEntry, Prisma } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import type { AppendLedgerEntryInput } from './wallet.types';

@Injectable()
export class LedgerRepository {
  /**
   * Ledger amounts are positive magnitudes; entry type supplies the sign.
   * TOP_UP, RELEASE, FEE_INCOME, and COMMISSION increase available funds.
   * HOLD decreases available and increases held; FINAL_CHARGE decreases held.
   */
  append(
    transaction: Prisma.TransactionClient,
    input: AppendLedgerEntryInput,
  ): Promise<LedgerEntry> {
    if (
      !input.amount.isFinite() ||
      !input.amount.greaterThan(0) ||
      input.amount.decimalPlaces() > 2
    ) {
      throw new DomainError(
        'INVALID_LEDGER_AMOUNT',
        'Ledger amount must be positive with no more than two decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (input.reason.trim().length === 0 || input.reason.length > 191) {
      throw new DomainError(
        'INVALID_LEDGER_REASON',
        'Ledger reason must contain between 1 and 191 characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    return transaction.ledgerEntry.create({
      data: {
        id: randomUUID(),
        walletId: input.walletId,
        paymentId: input.paymentId,
        topUpId: input.topUpId,
        agentId: input.agentId,
        type: input.type,
        amount: new Prisma.Decimal(input.amount.toFixed(2)),
        reason: input.reason,
        createdAt: input.createdAt ?? new Date(),
      },
    });
  }
}
