import { HttpStatus, Injectable } from '@nestjs/common';
import { PaymentState, Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { FraudChain } from '../fraud';
import {
  lockPayerWallet,
  WalletService,
  type InsufficientFundsHoldResult,
  type HoldResult,
} from '../accounts-wallet';
import type { FraudResult } from '../fraud';
import { applyPaymentTransition } from './payment-transition';

export interface PaymentFraudHoldInput {
  paymentId: string;
  payerAccountId: string;
  idempotencyKey: string;
  now: Date;
}

export type PaymentFraudHoldResult =
  | { status: 'held'; fraud: FraudResult; hold: HoldResult }
  | { status: 'fraud-rejected'; fraud: FraudResult }
  | {
      status: 'insufficient-funds';
      fraud: FraudResult;
      hold: InsufficientFundsHoldResult;
    };

@Injectable()
export class PaymentFraudHoldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fraudChain: FraudChain,
    private readonly walletService: WalletService,
  ) {}

  evaluateAndPlaceHold(
    input: PaymentFraudHoldInput,
  ): Promise<PaymentFraudHoldResult> {
    return this.prisma.$transaction(
      async (
        tx: Prisma.TransactionClient,
      ): Promise<PaymentFraudHoldResult> => {
        await lockPayerWallet(input.payerAccountId, tx);

        const payment = await tx.payment.findUnique({
          where: { id: input.paymentId },
          select: { payerId: true, amount: true, total: true, state: true },
        });
        if (!payment || payment.payerId !== input.payerAccountId) {
          throw new DomainError(
            'PAYMENT_NOT_FOUND',
            'Payment was not found for the payer account',
            HttpStatus.NOT_FOUND,
            { paymentId: input.paymentId },
          );
        }
        if (payment.state !== PaymentState.INITIATED) {
          throw new DomainError(
            'PAYMENT_NOT_HOLDABLE',
            'Only initiated payments can be checked and held',
            HttpStatus.CONFLICT,
            { paymentId: input.paymentId, state: payment.state },
          );
        }

        const fraud = await this.fraudChain.evaluate(
          {
            payerAccountId: input.payerAccountId,
            billAmount: new Decimal(payment.amount.toString()),
            now: input.now,
            excludePaymentId: input.paymentId,
          },
          tx,
        );
        if (!fraud.passed) {
          const reason = fraud.reason ?? 'fraud check failed';
          await applyPaymentTransition(
            tx,
            input.paymentId,
            PaymentState.INITIATED,
            'reject',
            input.now,
            reason,
            { rejectionReason: reason },
          );
          return { status: 'fraud-rejected', fraud };
        }

        const hold = await this.walletService.placeHold(
          {
            accountId: input.payerAccountId,
            paymentId: input.paymentId,
            idempotencyKey: input.idempotencyKey,
            amount: new Decimal(payment.total.toString()),
          },
          tx,
        );
        if (hold.ok === false) {
          await applyPaymentTransition(
            tx,
            input.paymentId,
            PaymentState.INITIATED,
            'reject',
            input.now,
            'insufficient funds',
            { rejectionReason: 'insufficient funds' },
          );
          return { status: 'insufficient-funds', fraud, hold };
        }

        await applyPaymentTransition(
          tx,
          input.paymentId,
          PaymentState.INITIATED,
          'holdFunds',
          input.now,
        );
        return { status: 'held', fraud, hold };
      },
    );
  }
}
