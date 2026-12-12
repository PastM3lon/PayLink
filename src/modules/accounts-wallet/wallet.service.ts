import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AuditActorType,
  HoldStatus,
  LedgerEntry,
  LedgerEntryType,
  PaymentState,
  Prisma,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import {
  CreditLedgerEntryType,
  CaptureHoldInput,
  HoldResult,
  LedgerActor,
  PlaceHoldInput,
  ReleaseHoldInput,
  WalletBalances,
  WalletBalance,
  WalletTransactionsPage,
} from './wallet.types';

interface LedgerBalanceRow {
  ledgerBalance: Prisma.Decimal;
  heldAmount: Prisma.Decimal;
}

async function getLedgerBalance(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  walletId: string,
): Promise<Pick<WalletBalance, 'ledgerBalance' | 'heldAmount'>> {
  const [aggregate] = await client.$queryRaw<LedgerBalanceRow[]>`
    SELECT
      COALESCE(
        SUM(
          CASE
            WHEN type IN ('TOP_UP', 'FEE_INCOME', 'COMMISSION') THEN amount
            WHEN type = 'FINAL_CHARGE' THEN -amount
            ELSE 0
          END
        ),
        CAST(0 AS DECIMAL(19, 2))
      ) AS ledgerBalance,
      COALESCE(
        SUM(
          CASE
            WHEN type = 'HOLD' THEN amount
            WHEN type IN ('RELEASE', 'FINAL_CHARGE') THEN -amount
            ELSE 0
          END
        ),
        CAST(0 AS DECIMAL(19, 2))
      ) AS heldAmount
    FROM ledger_entry
    WHERE wallet_id = ${walletId}
  `;

  if (!aggregate) {
    throw new Error('Ledger balance aggregation returned no result');
  }

  return {
    ledgerBalance: new Decimal(aggregate.ledgerBalance.toString()),
    heldAmount: new Decimal(aggregate.heldAmount.toString()),
  };
}

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Places a hold on available funds inside a database transaction.
   */
  async placeHold(input: PlaceHoldInput): Promise<HoldResult> {
    if (!input.amount.isFinite() || !input.amount.isPositive()) {
      throw new DomainError(
        'INVALID_HOLD_AMOUNT',
        'Hold amount must be a positive finite amount',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (input.amount.decimalPlaces() > 2) {
      throw new DomainError(
        'INVALID_HOLD_AMOUNT',
        'Hold amount must have no more than two decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.$transaction(async (transaction) => {
      const wallets = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM wallet
        WHERE account_id = ${input.accountId}
        FOR UPDATE
      `;
      const wallet = wallets[0];
      if (!wallet) {
        throw new DomainError(
          'WALLET_NOT_FOUND',
          'Wallet was not found for the account',
          HttpStatus.NOT_FOUND,
        );
      }

      const payment = await transaction.payment.findUnique({
        where: { id: input.paymentId },
        select: { payerId: true, total: true, state: true },
      });
      if (!payment || payment.payerId !== input.accountId) {
        throw new DomainError(
          'PAYMENT_NOT_FOUND',
          'Payment was not found for the account',
          HttpStatus.NOT_FOUND,
        );
      }

      if (!payment.total.equals(input.amount)) {
        throw new DomainError(
          'PAYMENT_AMOUNT_MISMATCH',
          'Hold amount must match the payment total',
          HttpStatus.BAD_REQUEST,
        );
      }

      const existingHold = await transaction.hold.findUnique({
        where: { paymentId: input.paymentId },
      });
      if (existingHold) {
        if (
          existingHold.walletId === wallet.id &&
          existingHold.amount.equals(input.amount) &&
          existingHold.status === HoldStatus.ACTIVE
        ) {
          return {
            holdId: existingHold.id,
            accountId: input.accountId,
            paymentId: input.paymentId,
            amount: new Decimal(existingHold.amount.toString()),
            status: 'HELD',
          };
        }

        throw new DomainError(
          'HOLD_ALREADY_EXISTS',
          'A different hold already exists for the payment',
          HttpStatus.CONFLICT,
        );
      }

      if (payment.state !== PaymentState.INITIATED) {
        throw new DomainError(
          'PAYMENT_NOT_HOLDABLE',
          'Only initiated payments can have funds held',
          HttpStatus.CONFLICT,
        );
      }

      const balance = await getLedgerBalance(transaction, wallet.id);
      const availableBalance = balance.ledgerBalance.minus(balance.heldAmount);
      if (availableBalance.lessThan(input.amount)) {
        throw new DomainError(
          'INSUFFICIENT_FUNDS',
          'Wallet has insufficient available funds',
          HttpStatus.UNPROCESSABLE_ENTITY,
          {
            availableBalance: availableBalance.toFixed(2),
            requestedAmount: input.amount.toFixed(2),
          },
        );
      }

      const now = new Date();
      const hold = await transaction.hold.create({
        data: {
          walletId: wallet.id,
          paymentId: input.paymentId,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          status: HoldStatus.ACTIVE,
          createdAt: now,
        },
      });

      await transaction.ledgerEntry.create({
        data: {
          walletId: wallet.id,
          paymentId: input.paymentId,
          type: LedgerEntryType.HOLD,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          reason: 'Funds reserved for payment',
          createdAt: now,
        },
      });

      await transaction.auditRecord.create({
        data: {
          actorType: AuditActorType.ACCOUNT,
          actorId: input.accountId,
          action: 'WALLET_HOLD_PLACED',
          reason: 'Funds reserved for payment',
          subjectType: 'payment',
          subjectId: input.paymentId,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          occurredAt: now,
        },
      });

      return {
        holdId: hold.id,
        accountId: input.accountId,
        paymentId: input.paymentId,
        amount: new Decimal(hold.amount.toString()),
        status: 'HELD',
      };
    });
  }

  /**
   * Releases funds reserved by a hold.
   */
  releaseHold(_input: ReleaseHoldInput): Promise<void> {
    void _input;
    throw new Error('Not implemented: WalletService.releaseHold');
  }

  /**
   * Captures a hold as a completed wallet debit.
   */
  captureHold(_input: CaptureHoldInput): Promise<void> {
    void _input;
    throw new Error('Not implemented: WalletService.captureHold');
  }

  /**
   * Returns the ledger-derived balance and currently held funds.
   */
  async getBalance(accountId: string): Promise<WalletBalance> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { accountId },
      select: { id: true },
    });
    if (!wallet) {
      throw new DomainError(
        'WALLET_NOT_FOUND',
        'Wallet was not found for the account',
        HttpStatus.NOT_FOUND,
      );
    }

    const balance = await getLedgerBalance(this.prisma, wallet.id);
    return {
      accountId,
      ...balance,
      availableBalance: balance.ledgerBalance.minus(balance.heldAmount),
    };
  }

  getBalances(_walletId: string): Promise<WalletBalances> {
    void _walletId;
    throw new Error('Not implemented: WalletService.getBalances');
  }

  credit(
    _walletId: string,
    _amount: Decimal,
    _type: CreditLedgerEntryType,
    _reason: string,
    _actor: LedgerActor,
    _transaction?: Prisma.TransactionClient,
  ): Promise<LedgerEntry> {
    void _walletId;
    void _amount;
    void _type;
    void _reason;
    void _actor;
    void _transaction;
    throw new Error('Not implemented: WalletService.credit');
  }

  getTransactions(
    _accountId: string,
    _page: number,
    _limit: number,
  ): Promise<WalletTransactionsPage> {
    void _accountId;
    void _page;
    void _limit;
    throw new Error('Not implemented: WalletService.getTransactions');
  }
}
