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
  ConfirmHoldOptions,
  ConfirmHoldResult,
  LedgerActor,
  PaymentHold,
  PlaceHoldInput,
  PlaceHoldResult,
  ReleaseHoldResult,
  WalletBalances,
  WalletBalance,
  WalletTransactionsPage,
} from './wallet.types';
import { LedgerRepository } from './ledger.repository';

interface LedgerBalanceRow {
  walletId: string;
  ledgerBalance: Prisma.Decimal;
  availableBalance: Prisma.Decimal;
  heldBalance: Prisma.Decimal;
}

async function getLedgerBalances(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  walletId: string,
): Promise<WalletBalances> {
  /*
   * Entries store positive magnitudes. TOP_UP, RELEASE, FEE_INCOME, and
   * COMMISSION increase available; HOLD reduces available and increases held;
   * FINAL_CHARGE reduces held without changing available a second time.
   */
  const [aggregate] = await client.$queryRaw<LedgerBalanceRow[]>`
    SELECT
      w.id AS walletId,
      COALESCE(
        SUM(
          CASE
            WHEN le.type IN ('TOP_UP', 'FEE_INCOME', 'COMMISSION') THEN le.amount
            WHEN le.type = 'FINAL_CHARGE' THEN -le.amount
            ELSE 0
          END
        ),
        CAST(0 AS DECIMAL(19, 2))
      ) AS ledgerBalance,
      COALESCE(
        SUM(
          CASE
            WHEN le.type IN ('TOP_UP', 'RELEASE', 'FEE_INCOME', 'COMMISSION') THEN le.amount
            WHEN le.type = 'HOLD' THEN -le.amount
            ELSE 0
          END
        ),
        CAST(0 AS DECIMAL(19, 2))
      ) AS availableBalance,
      COALESCE(
        SUM(
          CASE
            WHEN le.type = 'HOLD' THEN le.amount
            WHEN le.type IN ('RELEASE', 'FINAL_CHARGE') THEN -le.amount
            ELSE 0
          END
        ),
        CAST(0 AS DECIMAL(19, 2))
      ) AS heldBalance
    FROM wallet AS w
    LEFT JOIN ledger_entry AS le ON le.wallet_id = w.id
    WHERE w.id = ${walletId}
    GROUP BY w.id
  `;

  if (!aggregate) {
    throw new DomainError(
      'WALLET_NOT_FOUND',
      'Wallet was not found',
      HttpStatus.NOT_FOUND,
    );
  }

  return {
    walletId: aggregate.walletId,
    ledgerBalance: new Decimal(aggregate.ledgerBalance.toString()),
    availableBalance: new Decimal(aggregate.availableBalance.toString()),
    heldBalance: new Decimal(aggregate.heldBalance.toString()),
  };
}

@Injectable()
export class WalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerRepository: LedgerRepository,
  ) {}

  /**
   * Places a hold on available funds inside a database transaction.
   */
  async placeHold(
    input: PlaceHoldInput,
    _tx?: Prisma.TransactionClient,
  ): Promise<PlaceHoldResult> {
    void _tx;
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
            ok: true,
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

      const balance = await getLedgerBalances(transaction, wallet.id);
      const availableBalance = balance.availableBalance;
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
        ok: true,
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
  releaseHold(
    _holdId: string,
    _tx?: Prisma.TransactionClient,
  ): Promise<ReleaseHoldResult> {
    void _holdId;
    void _tx;
    throw new Error('Not implemented: WalletService.releaseHold');
  }

  confirmHold(
    _holdId: string,
    _options: ConfirmHoldOptions,
    _tx?: Prisma.TransactionClient,
  ): Promise<ConfirmHoldResult> {
    void _holdId;
    void _options;
    void _tx;
    throw new Error('Not implemented: WalletService.confirmHold');
  }

  getHoldByPaymentId(_paymentId: string): Promise<PaymentHold | null> {
    void _paymentId;
    throw new Error('Not implemented: WalletService.getHoldByPaymentId');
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

    const balance = await getLedgerBalances(this.prisma, wallet.id);
    return {
      accountId,
      ledgerBalance: balance.ledgerBalance,
      heldAmount: balance.heldBalance,
      availableBalance: balance.availableBalance,
    };
  }

  getBalances(walletId: string): Promise<WalletBalances> {
    return getLedgerBalances(this.prisma, walletId);
  }

  async credit(
    walletId: string,
    amount: Decimal,
    type: CreditLedgerEntryType,
    reason: string,
    actor: LedgerActor,
    transaction?: Prisma.TransactionClient,
  ): Promise<LedgerEntry> {
    if (!amount.isFinite() || !amount.greaterThan(0) || amount.decimalPlaces() > 2) {
      throw new DomainError(
        'INVALID_LEDGER_AMOUNT',
        'Credit amount must be positive with no more than two decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      type !== LedgerEntryType.TOP_UP &&
      type !== LedgerEntryType.FEE_INCOME &&
      type !== LedgerEntryType.COMMISSION
    ) {
      throw new DomainError(
        'INVALID_CREDIT_TYPE',
        'Only credit ledger entry types may be added with credit()',
        HttpStatus.BAD_REQUEST,
      );
    }

    const write = async (
      tx: Prisma.TransactionClient,
    ): Promise<LedgerEntry> => {
      const wallet = await tx.wallet.findUnique({
        where: { id: walletId },
        select: { id: true },
      });
      if (!wallet) {
        throw new DomainError(
          'WALLET_NOT_FOUND',
          'Wallet was not found',
          HttpStatus.NOT_FOUND,
        );
      }

      const createdAt = new Date();
      const entry = await this.ledgerRepository.append(tx, {
        walletId,
        amount,
        type,
        reason,
        createdAt,
      });
      await tx.auditRecord.create({
        data: {
          actorType: actor.actorType,
          actorId: actor.actorId,
          action: 'WALLET_CREDITED',
          reason,
          subjectType: 'wallet',
          subjectId: walletId,
          amount: new Prisma.Decimal(amount.toFixed(2)),
          occurredAt: createdAt,
        },
      });
      return entry;
    };

    return transaction ? write(transaction) : this.prisma.$transaction(write);
  }

  async getTransactions(
    accountId: string,
    page: number,
    limit: number,
  ): Promise<WalletTransactionsPage> {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      page - 1 > Math.floor(Number.MAX_SAFE_INTEGER / limit)
    ) {
      throw new DomainError(
        'INVALID_PAGINATION',
        'Page must be positive and limit must be between 1 and 100',
        HttpStatus.BAD_REQUEST,
        { page, limit },
      );
    }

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

    const where = { walletId: wallet.id };
    const [entries, total] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        select: {
          id: true,
          type: true,
          amount: true,
          reason: true,
          createdAt: true,
          paymentId: true,
          topUpId: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    return {
      entries,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    };
  }
}
