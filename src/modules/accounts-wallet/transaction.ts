import { HttpStatus } from '@nestjs/common';
import { Prisma, Wallet } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';

export type Tx = Prisma.TransactionClient;

export interface TransactionRunner {
  <T>(operation: (tx: Tx) => Promise<T>): Promise<T>;
}

export async function lockPayerWallet(
  accountId: string,
  tx: Tx,
): Promise<Wallet> {
  const wallets = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM wallet
    WHERE account_id = ${accountId}
    FOR UPDATE
  `;
  const lockedWallet = wallets[0];
  if (!lockedWallet) {
    throw new DomainError(
      'WALLET_NOT_FOUND',
      'Wallet was not found',
      HttpStatus.NOT_FOUND,
      { accountId },
    );
  }

  const wallet = await tx.wallet.findUnique({
    where: { id: lockedWallet.id },
  });
  if (!wallet) {
    throw new DomainError(
      'WALLET_NOT_FOUND',
      'Wallet was not found',
      HttpStatus.NOT_FOUND,
      { accountId },
    );
  }

  return wallet;
}
