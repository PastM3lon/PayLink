import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  AccountRole,
  AuditActorType,
  HoldStatus,
  LedgerEntry,
  LedgerEntryType,
  PaymentState,
  Prisma,
  TopUpMethod,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';
import {
  CreditLedgerEntryType,
  CaptureHoldInput,
  ConfirmHoldOptions,
  ConfirmHoldResult,
  InsufficientFundsHoldResult,
  LedgerActor,
  PaymentHold,
  PlaceHoldInput,
  PlaceHoldResult,
  ReleaseHoldResult,
  WalletBalances,
  WalletBalance,
  WalletTransactionsPage,
  TopUpInput,
  TopUpResult,
} from './wallet.types';
import { LedgerRepository } from './ledger.repository';

interface LedgerBalanceRow {
  walletId: string;
  ledgerBalance: Prisma.Decimal;
  availableBalance: Prisma.Decimal;
  heldBalance: Prisma.Decimal;
}

interface LockedHoldRow {
  id: string;
  walletId: string;
  paymentId: string;
  ownerAccountId: string;
  amount: Prisma.Decimal;
  status: HoldStatus;
}

type TopUpWithLedger = Prisma.TopUpGetPayload<{
  include: { ledgerEntry: true };
}>;

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function createTopUpFingerprint(
  input: TopUpInput,
  targetAccountId: string,
): string {
  const canonicalRequest = JSON.stringify({
    actorAccountId: input.actorAccountId,
    targetAccountId,
    amount: input.amount.toFixed(2),
    method: input.method,
  });
  return createHash('sha256').update(canonicalRequest).digest('hex');
}

function toTopUpResult(
  topUp: TopUpWithLedger,
  requestFingerprint: string,
  idempotencyKey: string,
): TopUpResult {
  if (topUp.requestFingerprint !== requestFingerprint) {
    throw new DomainError(
      'IDEMPOTENCY_KEY_REUSED',
      'The idempotency key was already used for a different top-up request',
      HttpStatus.CONFLICT,
      { idempotencyKey },
    );
  }
  if (!topUp.ledgerEntry) {
    throw new DomainError(
      'TOP_UP_LEDGER_ENTRY_MISSING',
      'The persisted top-up does not have its ledger entry',
      HttpStatus.INTERNAL_SERVER_ERROR,
      { topUpId: topUp.id },
    );
  }

  return {
    topUpId: topUp.id,
    ledgerEntryId: topUp.ledgerEntry.id,
    walletId: topUp.walletId,
    amount: new Decimal(topUp.amount.toString()),
    method: topUp.method,
    agentId: topUp.agentId,
    createdAt: topUp.createdAt,
  };
}

async function lockWalletRow(
  transaction: Prisma.TransactionClient,
  walletId: string,
): Promise<void> {
  const wallets = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM wallet
    WHERE id = ${walletId}
    FOR UPDATE
  `;
  if (!wallets[0]) {
    throw new DomainError(
      'WALLET_NOT_FOUND',
      'Wallet was not found',
      HttpStatus.NOT_FOUND,
    );
  }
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
    private readonly configuration: ConfigurationService,
    private readonly auditLog: AuditLog,
  ) {}

  /**
   * Reserves available funds, returning insufficiency as a result rather than an exception.
   */
  async placeHold(
    input: PlaceHoldInput,
    tx?: Prisma.TransactionClient,
  ): Promise<PlaceHoldResult> {
    if (!input.amount.isFinite() || !input.amount.greaterThan(0)) {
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

    const operation = async (
      transaction: Prisma.TransactionClient,
    ): Promise<PlaceHoldResult> => {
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
        const insufficient: InsufficientFundsHoldResult = {
          ok: false,
          code: 'INSUFFICIENT_FUNDS',
          availableBalance: new Decimal(availableBalance.toString()),
          requestedAmount: new Decimal(input.amount.toString()),
        };
        return insufficient;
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

      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: input.accountId,
          action: 'WALLET_HOLD_PLACED',
          reason: 'Funds reserved for payment',
          subjectType: 'payment',
          subjectId: input.paymentId,
          ownerAccountId: input.accountId,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          occurredAt: now,
        },
        transaction,
      );

      return {
        ok: true,
        holdId: hold.id,
        accountId: input.accountId,
        paymentId: input.paymentId,
        amount: new Decimal(hold.amount.toString()),
        status: 'HELD',
      };
    };

    return tx ? operation(tx) : this.prisma.$transaction(operation);
  }

  /** Releases an active hold and its funds atomically. */
  releaseHold(
    holdId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ReleaseHoldResult> {
    const operation = async (
      transaction: Prisma.TransactionClient,
    ): Promise<ReleaseHoldResult> => {
      const hold = await this.lockHoldWalletAndRow(transaction, holdId);
      if (hold.status === HoldStatus.RELEASED) {
        return { released: false };
      }
      if (hold.status !== HoldStatus.ACTIVE) {
        throw new DomainError(
          'HOLD_NOT_ACTIVE',
          'Only an active hold can be released',
          HttpStatus.CONFLICT,
          { holdId, status: hold.status },
        );
      }

      const now = new Date();
      await transaction.hold.update({
        where: { id: hold.id },
        data: { status: HoldStatus.RELEASED, closedAt: now },
      });
      await this.ledgerRepository.append(transaction, {
        walletId: hold.walletId,
        paymentId: hold.paymentId,
        type: LedgerEntryType.RELEASE,
        amount: new Decimal(hold.amount.toString()),
        reason: 'Funds released after payment failure',
        createdAt: now,
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          action: 'WALLET_HOLD_RELEASED',
          reason: 'Funds released after payment failure',
          subjectType: 'payment',
          subjectId: hold.paymentId,
          ownerAccountId: hold.ownerAccountId,
          amount: new Prisma.Decimal(hold.amount.toString()),
          occurredAt: now,
        },
        transaction,
      );
      return { released: true };
    };

    return tx ? operation(tx) : this.prisma.$transaction(operation);
  }

  /** Charges an active hold and records fee income and optional agent commission atomically. */
  async confirmHold(
    holdId: string,
    options: ConfirmHoldOptions,
    tx?: Prisma.TransactionClient,
  ): Promise<ConfirmHoldResult> {
    const validateAmount = (amount: Decimal, field: string): void => {
      if (!amount.isFinite() || amount.lessThan(0) || amount.decimalPlaces() > 2) {
        throw new DomainError(
          'INVALID_HOLD_CONFIRMATION_AMOUNT',
          `${field} must be a non-negative amount with no more than two decimal places`,
          HttpStatus.BAD_REQUEST,
          { field },
        );
      }
    };
    validateAmount(options.fee, 'fee');
    if (options.commission) {
      validateAmount(options.commission, 'commission');
      if (options.commission.greaterThan(options.fee)) {
        throw new DomainError(
          'INVALID_HOLD_CONFIRMATION_AMOUNT',
          'Commission cannot exceed the fee',
          HttpStatus.BAD_REQUEST,
          { field: 'commission' },
        );
      }
    }

    const operation = async (
      transaction: Prisma.TransactionClient,
    ): Promise<ConfirmHoldResult> => {
      const hold = await this.lockHoldWalletAndRow(transaction, holdId);
      if (hold.status === HoldStatus.CHARGED) {
        return { confirmed: false };
      }
      if (hold.status !== HoldStatus.ACTIVE) {
        throw new DomainError(
          'HOLD_NOT_ACTIVE',
          'Only an active hold can be confirmed',
          HttpStatus.CONFLICT,
          { holdId, status: hold.status },
        );
      }

      const payment = await transaction.payment.findUnique({
        where: { id: hold.paymentId },
        select: { payerId: true, total: true, fee: true, agentId: true },
      });
      if (!payment || !payment.total.equals(hold.amount)) {
        throw new DomainError(
          'HOLD_PAYMENT_MISMATCH',
          'The hold does not match its payment',
          HttpStatus.CONFLICT,
          { holdId, paymentId: hold.paymentId },
        );
      }
      if (!payment.fee.equals(options.fee)) {
        throw new DomainError(
          'PAYMENT_FEE_MISMATCH',
          'Confirmation fee must match the payment fee',
          HttpStatus.CONFLICT,
          { paymentId: hold.paymentId },
        );
      }

      const payerWallet = await transaction.wallet.findUnique({
        where: { id: hold.walletId },
        select: { accountId: true },
      });
      if (!payerWallet || payerWallet.accountId !== payment.payerId) {
        throw new DomainError(
          'HOLD_PAYMENT_MISMATCH',
          'The hold wallet does not belong to the payment payer',
          HttpStatus.CONFLICT,
          { holdId, paymentId: hold.paymentId },
        );
      }

      let feeWalletId: string | undefined;
      if (options.fee.greaterThan(0)) {
        const feeIncomeAccountId = await this.configuration.get(
          CONFIGURATION_KEYS.system.feeIncomeAccountId,
        );
        const platformAccount = await transaction.account.findUnique({
          where: { id: feeIncomeAccountId },
          select: {
            role: true,
            wallet: { select: { id: true } },
          },
        });
        if (
          platformAccount?.role !== AccountRole.ADMIN ||
          !platformAccount.wallet
        ) {
          throw new DomainError(
            'PLATFORM_FEE_WALLET_NOT_FOUND',
            'A platform ADMIN wallet is required to record fee income',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }
        feeWalletId = platformAccount.wallet.id;
      }

      let agentWalletId: string | undefined;
      if (options.commission?.greaterThan(0)) {
        if (!payment.agentId) {
          throw new DomainError(
            'PAYMENT_AGENT_REQUIRED',
            'A payment agent is required to credit commission',
            HttpStatus.CONFLICT,
            { paymentId: hold.paymentId },
          );
        }
        const agent = await transaction.account.findUnique({
          where: { id: payment.agentId },
          select: { role: true, wallet: { select: { id: true } } },
        });
        if (agent?.role !== AccountRole.AGENT || !agent.wallet) {
          throw new DomainError(
            'AGENT_WALLET_NOT_FOUND',
            'The payment agent wallet was not found',
            HttpStatus.CONFLICT,
            { paymentId: hold.paymentId, agentId: payment.agentId },
          );
        }
        agentWalletId = agent.wallet.id;
      }

      const recipientWalletIds = [...new Set(
        [feeWalletId, agentWalletId].filter(
          (walletId): walletId is string =>
            walletId !== undefined && walletId !== hold.walletId,
        ),
      )].sort();
      for (const walletId of recipientWalletIds) {
        await lockWalletRow(transaction, walletId);
      }

      const now = new Date();
      await transaction.hold.update({
        where: { id: hold.id },
        data: { status: HoldStatus.CHARGED, closedAt: now },
      });
      await this.ledgerRepository.append(transaction, {
        walletId: hold.walletId,
        paymentId: hold.paymentId,
        type: LedgerEntryType.FINAL_CHARGE,
        amount: new Decimal(hold.amount.toString()),
        reason: 'Payment confirmed by biller',
        createdAt: now,
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.SYSTEM,
          actorId: null,
          action: 'WALLET_HOLD_CONFIRMED',
          reason: 'Payment confirmed by biller',
          subjectType: 'payment',
          subjectId: hold.paymentId,
          ownerAccountId: hold.ownerAccountId,
          amount: new Prisma.Decimal(hold.amount.toString()),
          occurredAt: now,
        },
        transaction,
      );

      if (feeWalletId && options.fee.greaterThan(0)) {
        await this.ledgerRepository.append(transaction, {
          walletId: feeWalletId,
          paymentId: hold.paymentId,
          type: LedgerEntryType.FEE_INCOME,
          amount: options.fee,
          reason: 'Payment fee income',
          createdAt: now,
        });
        await this.auditLog.record(
          {
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            action: 'PAYMENT_FEE_INCOME_CREDITED',
            reason: 'Payment fee income',
            subjectType: 'payment',
            subjectId: hold.paymentId,
            ownerAccountId: hold.ownerAccountId,
            amount: new Prisma.Decimal(options.fee.toFixed(2)),
            occurredAt: now,
          },
          transaction,
        );
      }

      if (agentWalletId && options.commission?.greaterThan(0) && payment.agentId) {
        await this.ledgerRepository.append(transaction, {
          walletId: agentWalletId,
          paymentId: hold.paymentId,
          agentId: payment.agentId,
          type: LedgerEntryType.COMMISSION,
          amount: options.commission,
          reason: 'Agent commission for completed payment',
          createdAt: now,
        });
        await this.auditLog.record(
          {
            actorType: AuditActorType.SYSTEM,
            actorId: null,
            action: 'AGENT_COMMISSION_CREDITED',
            reason: 'Agent commission for completed payment',
            subjectType: 'payment',
            subjectId: hold.paymentId,
            ownerAccountId: payment.agentId,
            amount: new Prisma.Decimal(options.commission.toFixed(2)),
            occurredAt: now,
          },
          transaction,
        );
      }

      return { confirmed: true };
    };

    return tx ? operation(tx) : this.prisma.$transaction(operation);
  }

  /** Finds the hold for a payment, or returns null when no hold was created. */
  getHoldByPaymentId(paymentId: string): Promise<PaymentHold | null> {
    return this.prisma.hold.findUnique({ where: { paymentId } });
  }

  private async lockHoldWalletAndRow(
    transaction: Prisma.TransactionClient,
    holdId: string,
  ): Promise<LockedHoldRow> {
    const holdReference = await transaction.hold.findUnique({
      where: { id: holdId },
      select: { walletId: true },
    });
    if (!holdReference) {
      throw new DomainError(
        'HOLD_NOT_FOUND',
        'Hold was not found',
        HttpStatus.NOT_FOUND,
        { holdId },
      );
    }

    await lockWalletRow(transaction, holdReference.walletId);
    const [hold] = await transaction.$queryRaw<LockedHoldRow[]>`
      SELECT
        hold.id,
        hold.wallet_id AS walletId,
        hold.payment_id AS paymentId,
        wallet.account_id AS ownerAccountId,
        hold.amount,
        hold.status
      FROM hold
      INNER JOIN wallet ON wallet.id = hold.wallet_id
      WHERE hold.id = ${holdId}
      FOR UPDATE
    `;
    if (!hold) {
      throw new DomainError(
        'HOLD_NOT_FOUND',
        'Hold was not found',
        HttpStatus.NOT_FOUND,
        { holdId },
      );
    }

    return hold;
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
        select: { id: true, accountId: true },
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
      await this.auditLog.record(
        {
          actorType: actor.actorType,
          actorId: actor.actorId,
          action: 'WALLET_CREDITED',
          reason,
          subjectType: 'wallet',
          subjectId: walletId,
          ownerAccountId: wallet.accountId,
          amount: new Prisma.Decimal(amount.toFixed(2)),
          occurredAt: createdAt,
        },
        tx,
      );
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

  async topUp(input: TopUpInput): Promise<TopUpResult> {
    if (
      !input.amount.isFinite() ||
      !input.amount.greaterThan(0) ||
      input.amount.decimalPlaces() > 2
    ) {
      throw new DomainError(
        'INVALID_TOP_UP_AMOUNT',
        'Top-up amount must be positive with no more than two decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      typeof input.idempotencyKey !== 'string' ||
      input.idempotencyKey.trim().length === 0
    ) {
      throw new DomainError(
        'MISSING_IDEMPOTENCY_KEY',
        'A valid Idempotency-Key header is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (input.idempotencyKey.length > 191) {
      throw new DomainError(
        'INVALID_IDEMPOTENCY_KEY',
        'Idempotency-Key must not exceed 191 characters',
        HttpStatus.BAD_REQUEST,
        { maxLength: 191 },
      );
    }
    if (
      input.method !== TopUpMethod.SIMULATED_CARD &&
      input.method !== TopUpMethod.AGENT_CASH
    ) {
      throw new DomainError(
        'INVALID_TOP_UP_METHOD',
        'Top-up method is not supported',
        HttpStatus.BAD_REQUEST,
        { method: input.method },
      );
    }

    const targetAccountId = input.targetAccountId ?? input.actorAccountId;
    if (!targetAccountId) {
      throw new DomainError(
        'TOP_UP_TARGET_REQUIRED',
        'A target customer account is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (
      input.method === TopUpMethod.AGENT_CASH &&
      !input.targetAccountId
    ) {
      throw new DomainError(
        'TOP_UP_TARGET_REQUIRED',
        'Agent cash top-ups require a target customer account',
        HttpStatus.BAD_REQUEST,
      );
    }

    const requestFingerprint = createTopUpFingerprint(input, targetAccountId);
    const operation = async (
      transaction: Prisma.TransactionClient,
    ): Promise<TopUpResult> => {
      const actor = await transaction.account.findUnique({
        where: { id: input.actorAccountId },
        select: { role: true },
      });
      if (!actor) {
        throw new DomainError(
          'UNAUTHENTICATED',
          'The top-up actor account was not found',
          HttpStatus.UNAUTHORIZED,
        );
      }

      if (
        input.method === TopUpMethod.AGENT_CASH &&
        actor.role !== AccountRole.AGENT
      ) {
        throw new DomainError(
          'FORBIDDEN',
          'Only an agent may perform an agent cash top-up',
          HttpStatus.FORBIDDEN,
        );
      }
      if (
        input.method === TopUpMethod.SIMULATED_CARD &&
        actor.role !== AccountRole.CUSTOMER &&
        actor.role !== AccountRole.AGENT
      ) {
        throw new DomainError(
          'FORBIDDEN',
          'Only customers and agents may perform a card top-up',
          HttpStatus.FORBIDDEN,
        );
      }

      const target = await transaction.account.findUnique({
        where: { id: targetAccountId },
        select: { id: true, role: true, wallet: { select: { id: true } } },
      });
      if (!target?.wallet) {
        throw new DomainError(
          'WALLET_NOT_FOUND',
          'The target account wallet was not found',
          HttpStatus.NOT_FOUND,
        );
      }

      const walletId = target.wallet.id;
      const uniqueWhere = {
        walletId_idempotencyKey: {
          walletId,
          idempotencyKey: input.idempotencyKey,
        },
      };
      const existing = await transaction.topUp.findUnique({
        where: uniqueWhere,
        include: { ledgerEntry: true },
      });
      if (existing) {
        return toTopUpResult(existing, requestFingerprint, input.idempotencyKey);
      }

      if (input.method === TopUpMethod.SIMULATED_CARD) {
        if (targetAccountId !== input.actorAccountId) {
          throw new DomainError(
            'TOP_UP_TARGET_FORBIDDEN',
            'A simulated card top-up may only credit the actor wallet',
            HttpStatus.FORBIDDEN,
          );
        }
      } else if (target.role !== AccountRole.CUSTOMER) {
        throw new DomainError(
          'TOP_UP_TARGET_FORBIDDEN',
          'Agent cash top-ups may only credit a customer wallet',
          HttpStatus.FORBIDDEN,
        );
      }

      const agentId =
        input.method === TopUpMethod.AGENT_CASH
          ? input.actorAccountId
          : null;
      const createdAt = new Date();
      const topUp = await transaction.topUp.create({
        data: {
          id: randomUUID(),
          walletId,
          agentId,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          method: input.method,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint,
          createdAt,
        },
      });
      const ledgerEntry = await this.ledgerRepository.append(transaction, {
        walletId,
        topUpId: topUp.id,
        agentId: agentId ?? undefined,
        type: LedgerEntryType.TOP_UP,
        amount: input.amount,
        reason: `Wallet top-up via ${input.method}`,
        createdAt,
      });
      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: input.actorAccountId,
          action: 'WALLET_TOP_UP',
          reason: `Wallet top-up via ${input.method}`,
          subjectType: 'top_up',
          subjectId: topUp.id,
          ownerAccountId: targetAccountId,
          amount: new Prisma.Decimal(input.amount.toFixed(2)),
          occurredAt: createdAt,
        },
        transaction,
      );

      return {
        topUpId: topUp.id,
        ledgerEntryId: ledgerEntry.id,
        walletId,
        amount: new Decimal(topUp.amount.toString()),
        method: topUp.method,
        agentId: topUp.agentId,
        createdAt: topUp.createdAt,
      };
    };

    try {
      return await this.prisma.$transaction(operation);
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      const wallet = await this.prisma.wallet.findUnique({
        where: { accountId: targetAccountId },
        select: { id: true },
      });
      if (!wallet) {
        throw error;
      }
      const persisted = await this.prisma.topUp.findUnique({
        where: {
          walletId_idempotencyKey: {
            walletId: wallet.id,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: { ledgerEntry: true },
      });
      if (!persisted) {
        throw error;
      }

      return toTopUpResult(
        persisted,
        requestFingerprint,
        input.idempotencyKey,
      );
    }
  }
}
