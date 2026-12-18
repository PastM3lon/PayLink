import {
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  AccountRole,
  BillerProtocol,
  PaymentState,
  Prisma,
  type Payment,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { PaymentEventPublisher } from '../../shared/payment-event-publisher';
import { FeeCalculator } from '../fees/fee-calculator';
import {
  ConfigurationService,
  CONFIGURATION_KEYS,
} from '../configuration';
import { WalletService } from '../accounts-wallet';
import {
  BILLER_GATEWAY,
  type BillerGateway,
  type BillerGatewayOutcome,
} from './biller-gateway';
import { findPaymentReplay, type PaymentReplay } from './idempotency';
import { PaymentFraudHoldService } from './payment-fraud-hold.service';
import { applyPaymentTransition } from './payment-transition';
import { CommissionPolicy } from './commission-policy';

const REPLAY_WAIT_GRACE_MS = 1_000;
const REPLAY_POLL_MS = 50;

export interface CreatePaymentInput {
  billerServiceId: string;
  inquiryId?: string;
  amount: string;
  billInput: Record<string, unknown>;
}

export interface CreateAgentPaymentInput extends CreatePaymentInput {
  customerId: string;
}

export interface PaymentView {
  id: string;
  reference: string;
  state: PaymentState;
  amount: string;
  fee: string;
  total: string;
  createdAt: string;
}

interface PaymentIdentity {
  customerId: string;
  payerId: string;
  agentId?: string;
  idempotencyOwnerId: string;
}

interface CreatedPaymentContext {
  payment: Payment;
  billerProtocol: BillerProtocol;
  isAsynchronous: boolean;
  rejectionReason?: string;
}

interface TransactionResult {
  replay?: PaymentReplay;
  created?: CreatedPaymentContext;
}

@Injectable()
export class PaymentFlowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fraudHold: PaymentFraudHoldService,
    private readonly wallet: WalletService,
    private readonly feeCalculator: FeeCalculator,
    private readonly configuration: ConfigurationService,
    private readonly commissionPolicy: CommissionPolicy,
    @Inject(BILLER_GATEWAY) private readonly gateway: BillerGateway,
    private readonly publisher: PaymentEventPublisher,
  ) {}

  async createPayment(
    input: CreatePaymentInput,
    customerId: string,
    idempotencyKey: string,
    now: Date,
  ): Promise<PaymentView> {
    const fingerprint = createPaymentRequestFingerprint(input);
    return this.createPaymentWithIdentity(
      input,
      {
        customerId,
        payerId: customerId,
        idempotencyOwnerId: customerId,
      },
      idempotencyKey,
      fingerprint,
      now,
    );
  }

  async createAgentPayment(
    input: CreateAgentPaymentInput,
    agentId: string,
    idempotencyKey: string,
    now: Date,
  ): Promise<PaymentView> {
    const { customerId, ...paymentInput } = input;
    return this.createPaymentWithIdentity(
      paymentInput,
      {
        customerId,
        payerId: agentId,
        agentId,
        idempotencyOwnerId: agentId,
      },
      idempotencyKey,
      createAgentPaymentRequestFingerprint(input),
      now,
    );
  }

  private async createPaymentWithIdentity(
    input: CreatePaymentInput,
    identity: PaymentIdentity,
    idempotencyKey: string,
    fingerprint: string,
    now: Date,
  ): Promise<PaymentView> {
    let result: TransactionResult;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const replay = await findPaymentReplay(
          tx,
          identity.idempotencyOwnerId,
          idempotencyKey,
        );
        if (replay) {
          compareFingerprint(replay, fingerprint);
          return { replay };
        }

        const created = await this.createInTransaction(
          tx,
          input,
          identity,
          idempotencyKey,
          fingerprint,
          now,
        );
        return { created };
      });
    } catch (error) {
      const replay = await this.findReplayAfterCreationFailure(
        identity.idempotencyOwnerId,
        idempotencyKey,
        fingerprint,
        input.inquiryId,
        error,
      );
      if (replay) {
        return this.waitForReplay(replay);
      }
      throw error;
    }

    if (result.replay) {
      return this.waitForReplay(result.replay);
    }
    if (!result.created) {
      throw new Error('Payment transaction returned no result');
    }
    if (result.created.rejectionReason) {
      const payment = await this.getPaymentById(result.created.payment.id);
      this.publishRejected(payment, result.created.rejectionReason, now);
      return toPaymentView(payment);
    }

    return this.processCreated(result.created, identity.payerId, idempotencyKey, now);
  }

  async getPayment(reference: string, accountId: string): Promise<PaymentView> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        reference,
        OR: [{ customerId: accountId }, { payerId: accountId }],
      },
    });
    if (!payment) {
      throw new DomainError(
        'PAYMENT_NOT_FOUND',
        'Payment was not found for the account',
        HttpStatus.NOT_FOUND,
        { reference },
      );
    }
    return toPaymentView(payment);
  }

  private async createInTransaction(
    tx: Prisma.TransactionClient,
    input: CreatePaymentInput,
    identity: PaymentIdentity,
    idempotencyKey: string,
    fingerprint: string,
    now: Date,
  ): Promise<CreatedPaymentContext> {
    const amount = parsePaymentAmount(input.amount);
    if (identity.agentId) {
      const customer = await tx.account.findUnique({
        where: { id: identity.customerId },
        select: { role: true },
      });
      if (customer?.role !== AccountRole.CUSTOMER) {
        throw new DomainError(
          'CUSTOMER_NOT_FOUND',
          'The payment customer was not found',
          HttpStatus.NOT_FOUND,
          { customerId: identity.customerId },
        );
      }
    }
    const billerService = await tx.billerService.findUnique({
      where: { id: input.billerServiceId },
      include: { biller: true },
    });
    if (!billerService) {
      throw new DomainError(
        'BILLER_SERVICE_NOT_FOUND',
        'Biller service was not found',
        HttpStatus.NOT_FOUND,
        { billerServiceId: input.billerServiceId },
      );
    }
    if (!billerService.active) {
      throw new DomainError(
        'BILLER_SERVICE_INACTIVE',
        'Biller service is inactive',
        HttpStatus.CONFLICT,
        { billerServiceId: input.billerServiceId },
      );
    }
    if (!billerService.biller.active) {
      throw new DomainError(
        'BILLER_INACTIVE',
        'Biller is inactive',
        HttpStatus.CONFLICT,
        { billerId: billerService.billerId },
      );
    }

    const amountRange = await this.configuration.getAmountRange();
    const serviceMin = new Decimal(billerService.minAmount.toString());
    const serviceMax = new Decimal(billerService.maxAmount.toString());
    const outsideAmountRange =
      amount.lessThan(amountRange.min)
      || amount.greaterThan(amountRange.max)
      || amount.lessThan(serviceMin)
      || amount.greaterThan(serviceMax);
    if (outsideAmountRange) {
      const reason = 'Amount outside the allowed payment range.';
      const payment = await tx.payment.create({
        data: {
          reference: `PAY-${randomUUID()}`,
          customerId: identity.customerId,
          payerId: identity.payerId,
          agentId: identity.agentId,
          billerServiceId: input.billerServiceId,
          billInput: input.billInput as Prisma.InputJsonValue,
          amount: new Prisma.Decimal(amount.toFixed(2)),
          fee: new Prisma.Decimal('0.00'),
          total: new Prisma.Decimal(amount.toFixed(2)),
          state: PaymentState.INITIATED,
          createdAt: now,
        },
      });
      await applyPaymentTransition(
        tx,
        payment.id,
        PaymentState.INITIATED,
        'reject',
        now,
        reason,
        { rejectionReason: reason },
      );
      await tx.idempotencyRecord.create({
        data: {
          customerId: identity.idempotencyOwnerId,
          idempotencyKey,
          requestFingerprint: fingerprint,
          paymentId: payment.id,
        },
      });
      return {
        payment,
        billerProtocol: billerService.biller.protocol,
        isAsynchronous: billerService.biller.isAsynchronous,
        rejectionReason: reason,
      };
    }

    if (billerService.biller.supportsLiveInquiry) {
      if (!input.inquiryId) {
        throw new DomainError(
          'INQUIRY_REQUIRED',
          'An inquiry is required for this biller service',
          HttpStatus.BAD_REQUEST,
          { billerServiceId: input.billerServiceId },
        );
      }
      await this.validateInquiry(
        tx,
        input.inquiryId,
        identity.customerId,
        input.billerServiceId,
        amount,
      );
    } else if (input.inquiryId) {
      throw new DomainError(
        'INQUIRY_NOT_APPLICABLE',
        'This biller service does not use live inquiry',
        HttpStatus.BAD_REQUEST,
        { billerServiceId: input.billerServiceId },
      );
    }

    const feeRuleKey = normalizeFeeRuleKey(billerService.name);
    const quote = await this.feeCalculator.calculate(
      billerService.billerId,
      feeRuleKey,
      amount,
      now,
    );

    if (input.inquiryId) {
      const consumed = await tx.inquiry.updateMany({
        where: {
          id: input.inquiryId,
          customerId: identity.customerId,
          billerServiceId: input.billerServiceId,
          used: false,
          amountDue: new Prisma.Decimal(amount.toFixed(2)),
        },
        data: { used: true },
      });
      if (consumed.count !== 1) {
        throw inquiryAlreadyUsedError(input.inquiryId);
      }
    }

    const payment = await tx.payment.create({
      data: {
        reference: `PAY-${randomUUID()}`,
        customerId: identity.customerId,
        payerId: identity.payerId,
        agentId: identity.agentId,
        billerServiceId: input.billerServiceId,
        inquiryId: input.inquiryId ?? null,
        billInput: input.billInput as Prisma.InputJsonValue,
        amount: new Prisma.Decimal(amount.toFixed(2)),
        fee: new Prisma.Decimal(quote.fee.toFixed(2)),
        total: new Prisma.Decimal(quote.total.toFixed(2)),
        state: PaymentState.INITIATED,
        createdAt: now,
      },
    });

    await tx.idempotencyRecord.create({
      data: {
        customerId: identity.idempotencyOwnerId,
        idempotencyKey,
        requestFingerprint: fingerprint,
        paymentId: payment.id,
      },
    });

    return {
      payment,
      billerProtocol: billerService.biller.protocol,
      isAsynchronous: billerService.biller.isAsynchronous,
    };
  }

  private async validateInquiry(
    tx: Prisma.TransactionClient,
    inquiryId: string,
    customerId: string,
    billerServiceId: string,
    amount: Decimal,
  ): Promise<void> {
    const inquiry = await tx.inquiry.findUnique({
      where: { id: inquiryId },
      select: {
        customerId: true,
        billerServiceId: true,
        amountDue: true,
        used: true,
      },
    });
    if (!inquiry) {
      throw new DomainError(
        'INQUIRY_NOT_FOUND',
        'Inquiry was not found',
        HttpStatus.NOT_FOUND,
        { inquiryId },
      );
    }
    if (inquiry.customerId !== customerId) {
      throw new DomainError(
        'INQUIRY_NOT_FOR_CUSTOMER',
        'The inquiry does not belong to this customer',
        HttpStatus.CONFLICT,
        { inquiryId },
      );
    }
    if (inquiry.billerServiceId !== billerServiceId) {
      throw new DomainError(
        'INQUIRY_SERVICE_MISMATCH',
        'The inquiry belongs to a different biller service',
        HttpStatus.CONFLICT,
        { inquiryId, billerServiceId },
      );
    }
    if (inquiry.used) {
      throw inquiryAlreadyUsedError(inquiryId);
    }
    if (!new Decimal(inquiry.amountDue.toString()).equals(amount)) {
      throw new DomainError(
        'INQUIRY_AMOUNT_MISMATCH',
        'The payment amount differs from the inquiry',
        HttpStatus.CONFLICT,
        { inquiryId, amount: amount.toFixed(2) },
      );
    }
  }

  private async processCreated(
    context: CreatedPaymentContext,
    payerAccountId: string,
    idempotencyKey: string,
    now: Date,
  ): Promise<PaymentView> {
    const result = await this.fraudHold.evaluateAndPlaceHold({
      paymentId: context.payment.id,
      payerAccountId,
      idempotencyKey,
      now,
    });

    if (result.status === 'fraud-rejected') {
      const payment = await this.getPaymentById(context.payment.id);
      this.publishRejected(payment, result.fraud.reason ?? 'fraud check failed', now);
      return toPaymentView(payment);
    }
    if (result.status === 'insufficient-funds') {
      const payment = await this.getPaymentById(context.payment.id);
      this.publishRejected(payment, 'insufficient funds', now);
      return toPaymentView(payment);
    }

    if (context.billerProtocol === BillerProtocol.BATCH_CSV) {
      return toPaymentView(await this.getPaymentById(context.payment.id));
    }

    await this.prisma.$transaction((tx) =>
      applyPaymentTransition(
        tx,
        context.payment.id,
        PaymentState.FUNDS_HELD,
        'markSentToBiller',
        now,
      ),
    );

    const outcome = await this.callGateway(context);
    if (outcome.outcome === 'accepted') {
      return toPaymentView(await this.getPaymentById(context.payment.id));
    }
    if (outcome.outcome === 'confirmed') {
      await this.completePayment(context.payment.id, now);
      const payment = await this.getPaymentById(context.payment.id);
      return toPaymentView(payment);
    }
    if (outcome.outcome === 'refused') {
      await this.failAndRefund(
        context,
        result.hold.holdId,
        outcome.reason,
        now,
      );
      const payment = await this.getPaymentById(context.payment.id);
      this.publishFailed(payment, outcome.reason, now);
      return toPaymentView(payment);
    }

    if (context.isAsynchronous) {
      return toPaymentView(await this.getPaymentById(context.payment.id));
    }

    await this.markUnknown(context.payment.id, now);
    return toPaymentView(await this.getPaymentById(context.payment.id));
  }

  private async callGateway(
    context: CreatedPaymentContext,
  ): Promise<BillerGatewayOutcome> {
    const request = {
      paymentReference: context.payment.reference,
      billerServiceId: context.payment.billerServiceId,
      amount: context.payment.amount.toString(),
      billInput: context.payment.billInput,
    };

    if (context.isAsynchronous) {
      try {
        return await this.gateway.pay(request);
      } catch {
        return { outcome: 'unclear' };
      }
    }

    const timeoutSeconds = await this.configuration.getDuration(
      CONFIGURATION_KEYS.biller.timeoutSeconds,
    );
    try {
      return await withTimeout(
        this.gateway.pay(request),
        timeoutSeconds * 1_000,
      );
    } catch {
      return { outcome: 'unclear' };
    }
  }

  async completePayment(
    paymentId: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({
        where: { id: paymentId },
      });
      if (!payment) {
        throw new DomainError(
          'PAYMENT_NOT_FOUND',
          'Payment was not found',
          HttpStatus.NOT_FOUND,
          { paymentId },
        );
      }
      await applyPaymentTransition(
        tx,
        paymentId,
        payment.state,
        'complete',
        now,
      );
      const hold = await tx.hold.findUnique({
        where: { paymentId },
        select: { id: true },
      });
      if (!hold) {
        throw new DomainError(
          'HOLD_NOT_FOUND',
          'The payment does not have a hold to confirm',
          HttpStatus.CONFLICT,
          { paymentId },
        );
      }
      const fee = new Decimal(payment.fee.toString());
      const commission = payment.agentId
        ? await this.commissionPolicy.calculate(fee)
        : undefined;
      await this.wallet.confirmHold(
        hold.id,
        commission
          ? { fee, commission }
          : { fee },
        tx,
      );
    });
    const payment = await this.getPaymentById(paymentId);
    this.publishCompleted(payment, now);
  }

  async failAndRefundByReference(
    paymentReference: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { reference: paymentReference },
    });
    if (!payment) {
      throw new DomainError(
        'PAYMENT_NOT_FOUND',
        'Payment was not found',
        HttpStatus.NOT_FOUND,
        { paymentReference },
      );
    }
    const hold = await this.prisma.hold.findUnique({
      where: { paymentId: payment.id },
    });
    if (!hold) {
      throw new DomainError(
        'HOLD_NOT_FOUND',
        'The payment does not have a hold to release',
        HttpStatus.CONFLICT,
        { paymentId: payment.id },
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await applyPaymentTransition(
        tx,
        payment.id,
        payment.state,
        'fail',
        now,
        reason,
        { failureReason: reason },
      );
      await this.wallet.releaseHold(hold.id, tx);
      await applyPaymentTransition(
        tx,
        payment.id,
        PaymentState.FAILED,
        'refund',
        now,
      );
    });
    const updatedPayment = await this.getPaymentById(payment.id);
    this.publishFailed(updatedPayment, reason, now);
  }

  async processBillerCallback(
    paymentReference: string,
    billerReference: string,
    status: 'COMPLETED' | 'FAILED',
    reason: string,
    now: Date,
  ): Promise<{ applied: boolean; paymentState: PaymentState }> {
    const payment = await this.prisma.payment.findUnique({
      where: { reference: paymentReference },
    });
    if (!payment) {
      throw new DomainError(
        'PAYMENT_NOT_FOUND',
        'Payment was not found',
        HttpStatus.NOT_FOUND,
        { paymentReference },
      );
    }

    if (payment.state === PaymentState.COMPLETED) {
      return { applied: false, paymentState: payment.state };
    }
    if (payment.state === PaymentState.FAILED || payment.state === PaymentState.REFUNDED || payment.state === PaymentState.REJECTED) {
      return { applied: false, paymentState: payment.state };
    }
    if (payment.state === PaymentState.FUNDS_HELD) {
      return { applied: false, paymentState: payment.state };
    }
    if (payment.state !== PaymentState.SENT_TO_BILLER) {
      return { applied: false, paymentState: payment.state };
    }

    if (status === 'COMPLETED') {
      await this.completePayment(payment.id, now);
      return { applied: true, paymentState: PaymentState.COMPLETED };
    }

    if (status === 'FAILED') {
      await this.failAndRefundByReference(paymentReference, reason, now);
      return { applied: true, paymentState: PaymentState.REFUNDED };
    }

    return { applied: false, paymentState: payment.state };
  }

  /**
   * Applies a biller status-query result to an UNKNOWN payment.
   * PENDING/UNKNOWN answers leave the hold in place; only a final answer
   * completes or refunds the payment.
   */
  async resolveStatusQuery(
    paymentReference: string,
    status: 'COMPLETED' | 'FAILED' | 'PENDING' | 'UNKNOWN',
    reason: string | undefined,
    now: Date,
  ): Promise<{ applied: boolean; paymentState: PaymentState }> {
    const payment = await this.prisma.payment.findUnique({
      where: { reference: paymentReference },
    });
    if (!payment) {
      throw new DomainError(
        'PAYMENT_NOT_FOUND',
        'Payment was not found',
        HttpStatus.NOT_FOUND,
        { paymentReference },
      );
    }
    if (payment.state !== PaymentState.UNKNOWN) {
      return { applied: false, paymentState: payment.state };
    }

    if (status === 'COMPLETED') {
      await this.completePayment(payment.id, now);
      return { applied: true, paymentState: PaymentState.COMPLETED };
    }

    if (status === 'FAILED') {
      await this.failAndRefundByReference(
        paymentReference,
        reason ?? 'Biller refused the payment',
        now,
      );
      return { applied: true, paymentState: PaymentState.REFUNDED };
    }

    return { applied: false, paymentState: PaymentState.UNKNOWN };
  }

  private async failAndRefund(
    context: CreatedPaymentContext,
    holdId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await applyPaymentTransition(
        tx,
        context.payment.id,
        PaymentState.SENT_TO_BILLER,
        'fail',
        now,
        reason,
        { failureReason: reason },
      );
      await this.wallet.releaseHold(holdId, tx);
      await applyPaymentTransition(
        tx,
        context.payment.id,
        PaymentState.FAILED,
        'refund',
        now,
      );
    });
  }

  private async markUnknown(paymentId: string, now: Date): Promise<void> {
    await this.prisma.$transaction((tx) =>
      applyPaymentTransition(
        tx,
        paymentId,
        PaymentState.SENT_TO_BILLER,
        'markUnknown',
        now,
      ),
    );
  }

  private async waitForReplay(replay: PaymentReplay): Promise<PaymentView> {
    let current = replay;
    if (!isWaitingState(current.state) || isRestingReplay(current)) {
      return toPaymentView(current);
    }

    const deadline = Date.now() + await this.getReplayWaitMs();
    while (isWaitingState(current.state) && Date.now() <= deadline) {
      await sleep(REPLAY_POLL_MS);
      const updated = await this.prisma.payment.findUnique({
        where: { id: current.id },
      });
      if (updated) {
        current = {
          ...updated,
          requestFingerprint: current.requestFingerprint,
          billerProtocol: current.billerProtocol,
          isAsynchronous: current.isAsynchronous,
        };
        if (isRestingReplay(current)) {
          break;
        }
      }
    }
    return toPaymentView(current);
  }

  private async findReplayAfterCreationFailure(
    customerId: string,
    idempotencyKey: string,
    fingerprint: string,
    inquiryId: string | undefined,
    error: unknown,
  ): Promise<PaymentReplay | null> {
    const findReplay = () => this.prisma.$transaction((tx) =>
      findPaymentReplay(tx, customerId, idempotencyKey),
    );
    const existing = await findReplay();
    if (existing) {
      compareFingerprint(existing, fingerprint);
      return existing;
    }
    if (!isConcurrentCreationError(error)) {
      return null;
    }
    await this.throwIfInquiryUsed(inquiryId);

    const deadline = Date.now() + await this.getReplayWaitMs();
    while (Date.now() <= deadline) {
      const replay = await findReplay();
      if (replay) {
        compareFingerprint(replay, fingerprint);
        return replay;
      }
      await this.throwIfInquiryUsed(inquiryId);
      await sleep(REPLAY_POLL_MS);
    }
    return null;
  }

  private async throwIfInquiryUsed(inquiryId: string | undefined): Promise<void> {
    if (!inquiryId) {
      return;
    }
    const inquiry = await this.prisma.inquiry.findUnique({
      where: { id: inquiryId },
      select: { used: true },
    });
    if (inquiry?.used) {
      throw inquiryAlreadyUsedError(inquiryId);
    }
  }

  private async getReplayWaitMs(): Promise<number> {
    const timeoutSeconds = await this.configuration.getDuration(
      CONFIGURATION_KEYS.biller.timeoutSeconds,
    );
    return timeoutSeconds * 1_000 + REPLAY_WAIT_GRACE_MS;
  }

  private async getPaymentById(paymentId: string): Promise<Payment> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment) {
      throw new DomainError(
        'PAYMENT_NOT_FOUND',
        'Payment was not found',
        HttpStatus.NOT_FOUND,
        { paymentId },
      );
    }
    return payment;
  }

  private publishRejected(payment: Payment, reason: string, now: Date): void {
    const recipients = payment.agentId
      ? [payment.agentId]
      : [payment.customerId];
    for (const accountId of recipients) {
      this.publisher.publish({
        type: 'PaymentRejected',
        payload: {
          paymentId: payment.id,
          accountId,
          amount: new Decimal(payment.amount.toString()),
          currency: 'EGP',
          occurredAt: now,
          reason,
        },
      });
    }
  }

  private publishCompleted(payment: Payment, now: Date): void {
    const recipients = new Set(
      [payment.customerId, payment.agentId].filter(
        (accountId): accountId is string => accountId !== null,
      ),
    );
    for (const accountId of recipients) {
      this.publisher.publish({
        type: 'PaymentCompleted',
        payload: {
          paymentId: payment.id,
          accountId,
          amount: new Decimal(payment.amount.toString()),
          currency: 'EGP',
          occurredAt: now,
        },
      });
    }
  }

  private publishFailed(payment: Payment, reason: string, now: Date): void {
    const recipients = new Set(
      [payment.customerId, payment.agentId].filter(
        (accountId): accountId is string => accountId !== null,
      ),
    );
    for (const accountId of recipients) {
      this.publisher.publish({
        type: 'PaymentFailed',
        payload: {
          paymentId: payment.id,
          accountId,
          amount: new Decimal(payment.amount.toString()),
          currency: 'EGP',
          occurredAt: now,
          reason,
        },
      });
    }
  }
}

export function createPaymentRequestFingerprint(
  input: CreatePaymentInput,
): string {
  const fingerprint = JSON.stringify(paymentFingerprintFields(input));
  return createHash('sha256').update(fingerprint).digest('hex');
}

export function createAgentPaymentRequestFingerprint(
  input: CreateAgentPaymentInput,
): string {
  const { customerId, ...paymentInput } = input;
  const fingerprint = JSON.stringify({
    customerId,
    ...paymentFingerprintFields(paymentInput),
  });
  return createHash('sha256').update(fingerprint).digest('hex');
}

function paymentFingerprintFields(input: CreatePaymentInput) {
  return {
    billerServiceId: input.billerServiceId,
    inquiryId: input.inquiryId ?? null,
    amount: parsePaymentAmount(input.amount).toFixed(2),
    billInput: canonicalize(input.billInput),
  };
}

function parsePaymentAmount(value: string): Decimal {
  if (
    typeof value !== 'string'
    || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)
  ) {
    throw new DomainError(
      'INVALID_PAYMENT_AMOUNT',
      'Payment amount must be a decimal string',
      HttpStatus.BAD_REQUEST,
    );
  }
  const amount = new Decimal(value);
  if (!amount.isFinite() || amount.decimalPlaces() > 2) {
    throw new DomainError(
      'INVALID_PAYMENT_AMOUNT',
      'Payment amount must be finite with no more than two decimal places',
      HttpStatus.BAD_REQUEST,
    );
  }
  return amount;
}

function normalizeFeeRuleKey(name: string): string {
  return name.trim().toLowerCase();
}

function compareFingerprint(
  replay: PaymentReplay,
  fingerprint: string,
): void {
  if (replay.requestFingerprint !== fingerprint) {
    throw new DomainError(
      'IDEMPOTENCY_KEY_REUSED',
      'The Idempotency-Key was already used for a different request',
      HttpStatus.CONFLICT,
      { idempotencyKey: 'already used' },
    );
  }
}

function isWaitingState(state: PaymentState): boolean {
  return state === PaymentState.INITIATED
    || state === PaymentState.FUNDS_HELD
    || state === PaymentState.SENT_TO_BILLER
    || state === PaymentState.FAILED;
}

function isRestingReplay(payment: PaymentReplay): boolean {
  return (
    (
      payment.state === PaymentState.FUNDS_HELD
      && payment.billerProtocol === BillerProtocol.BATCH_CSV
    )
    || (
      payment.state === PaymentState.SENT_TO_BILLER
      && payment.isAsynchronous === true
    )
  );
}

function inquiryAlreadyUsedError(inquiryId: string): DomainError {
  return new DomainError(
    'INQUIRY_ALREADY_USED',
    'The inquiry has already been used',
    HttpStatus.CONFLICT,
    { inquiryId },
  );
}

function isConcurrentCreationError(error: unknown): boolean {
  return (
    typeof error === 'object'
    && error !== null
    && 'code' in error
    && (error.code === 'P2002' || error.code === 'P2034')
  );
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

function toPaymentView(payment: Payment): PaymentView {
  return {
    id: payment.id,
    reference: payment.reference,
    state: payment.state,
    amount: payment.amount.toFixed(2),
    fee: payment.fee.toFixed(2),
    total: payment.total.toFixed(2),
    createdAt: payment.createdAt.toISOString(),
  };
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve({ outcome: 'unclear' } as T);
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
