import { Injectable } from '@nestjs/common';
import type { LedgerEntry, Prisma } from '@prisma/client';
import type { AppendLedgerEntryInput } from './wallet.types';

@Injectable()
export class LedgerRepository {
  append(
    _transaction: Prisma.TransactionClient,
    _input: AppendLedgerEntryInput,
  ): Promise<LedgerEntry> {
    void _transaction;
    void _input;
    throw new Error('Not implemented: LedgerRepository.append');
  }
}
