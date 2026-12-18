import { Injectable } from '@nestjs/common';
import { BillerCallbackOutcome } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import { PaymentFlowService } from '../payment-processing/payment-flow.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TopUpNetCallbackDto, TopUpNetCallbackStatus } from './topupnet-callback.dto';

export interface CallbackLogResult {
  callbackId: string;
  outcome: BillerCallbackOutcome;
  ignoreReason?: string;
  paymentState?: string;
  applied: boolean;
}

@Injectable()
export class TopUpNetCallbackService {
  // Serialize same-process redeliveries until the first callback is persisted.
  private readonly callbacksInFlight = new Map<
    string,
    Promise<CallbackLogResult>
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentFlow: PaymentFlowService,
  ) {}

  async handleCallback(
    dto: TopUpNetCallbackDto,
    now: Date = new Date(),
  ): Promise<CallbackLogResult> {
    const inFlight = this.callbacksInFlight.get(dto.eventId);
    if (inFlight) {
      await inFlight;
      return this.processCallback(dto, now);
    }

    const processing = this.processCallback(dto, now);
    this.callbacksInFlight.set(dto.eventId, processing);
    try {
      return await processing;
    } finally {
      if (this.callbacksInFlight.get(dto.eventId) === processing) {
        this.callbacksInFlight.delete(dto.eventId);
      }
    }
  }

  private async processCallback(
    dto: TopUpNetCallbackDto,
    now: Date,
  ): Promise<CallbackLogResult> {
    // 1. Check for duplicate eventId (idempotency)
    const existingByEventId = await this.prisma.billerCallback.findFirst({
      where: { result: dto.eventId },
    });

    if (existingByEventId) {
      // Duplicate callback - log as ignored and return 200
      const ignoredCallback = await this.prisma.billerCallback.create({
        data: {
          paymentId: existingByEventId.paymentId,
          paymentReference: dto.paymentReference,
          result: dto.eventId,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: 'Duplicate eventId',
          receivedAt: now,
        },
      });
      return {
        callbackId: ignoredCallback.id,
        outcome: BillerCallbackOutcome.IGNORED,
        ignoreReason: 'Duplicate eventId',
        applied: false,
      };
    }

    // 2. Find payment by paymentReference
    const payment = await this.prisma.payment.findUnique({
      where: { reference: dto.paymentReference },
    });

    if (!payment) {
      // Unknown paymentReference - log and ignore
      const ignoredCallback = await this.prisma.billerCallback.create({
        data: {
          paymentId: null,
          paymentReference: dto.paymentReference,
          result: dto.eventId,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: 'Unknown paymentReference',
          receivedAt: now,
        },
      });
      return {
        callbackId: ignoredCallback.id,
        outcome: BillerCallbackOutcome.IGNORED,
        ignoreReason: 'Unknown paymentReference',
        applied: false,
      };
    }

    // 3. Check if payment is already in a final state
    const finalStates = ['COMPLETED', 'FAILED', 'REFUNDED', 'REJECTED'];
    if (finalStates.includes(payment.state)) {
      const ignoredCallback = await this.prisma.billerCallback.create({
        data: {
          paymentId: payment.id,
          paymentReference: dto.paymentReference,
          result: dto.eventId,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: `Payment already in ${payment.state} state`,
          receivedAt: now,
        },
      });
      return {
        callbackId: ignoredCallback.id,
        outcome: BillerCallbackOutcome.IGNORED,
        ignoreReason: `Payment already in ${payment.state} state`,
        paymentState: payment.state,
        applied: false,
      };
    }

    // 4. Check if payment is in FUNDS_HELD (not yet sent to biller)
    if (payment.state === 'FUNDS_HELD') {
      const ignoredCallback = await this.prisma.billerCallback.create({
        data: {
          paymentId: payment.id,
          paymentReference: dto.paymentReference,
          result: dto.eventId,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: 'Payment not yet sent to biller (FUNDS_HELD)',
          receivedAt: now,
        },
      });
      return {
        callbackId: ignoredCallback.id,
        outcome: BillerCallbackOutcome.IGNORED,
        ignoreReason: 'Payment not yet sent to biller (FUNDS_HELD)',
        paymentState: payment.state,
        applied: false,
      };
    }

    // 5. Only process if payment is in SENT_TO_BILLER state
    if (payment.state !== 'SENT_TO_BILLER') {
      const ignoredCallback = await this.prisma.billerCallback.create({
        data: {
          paymentId: payment.id,
          paymentReference: dto.paymentReference,
          result: dto.eventId,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: `Callback not applicable for state ${payment.state}`,
          receivedAt: now,
        },
      });
      return {
        callbackId: ignoredCallback.id,
        outcome: BillerCallbackOutcome.IGNORED,
        ignoreReason: `Callback not applicable for state ${payment.state}`,
        paymentState: payment.state,
        applied: false,
      };
    }

    // 6. Process the valid callback
    const reason = dto.message ?? (dto.status === TopUpNetCallbackStatus.FAILED ? 'Biller reported failure' : 'Biller reported completion');

    let result: { applied: boolean; paymentState: string };
    try {
      result = await this.paymentFlow.processBillerCallback(
        dto.paymentReference,
        dto.billerReference,
        dto.status,
        reason,
        now,
      );
    } catch (error) {
      if (error instanceof DomainError && error.code === 'PAYMENT_NOT_FOUND') {
        // This shouldn't happen since we already checked, but handle it
        const ignoredCallback = await this.prisma.billerCallback.create({
          data: {
            paymentId: payment.id,
            paymentReference: dto.paymentReference,
            result: dto.eventId,
            outcome: BillerCallbackOutcome.IGNORED,
            ignoreReason: 'Payment not found during processing',
            receivedAt: now,
          },
        });
        return {
          callbackId: ignoredCallback.id,
          outcome: BillerCallbackOutcome.IGNORED,
          ignoreReason: 'Payment not found during processing',
          applied: false,
        };
      }
      throw error;
    }

    // Log the successful callback
    const loggedCallback = await this.prisma.billerCallback.create({
      data: {
        paymentId: payment.id,
        paymentReference: dto.paymentReference,
        result: dto.eventId,
        outcome: result.applied ? BillerCallbackOutcome.APPLIED : BillerCallbackOutcome.IGNORED,
        ignoreReason: result.applied ? undefined : `Callback not applied, payment state: ${result.paymentState}`,
        receivedAt: now,
      },
    });

    // Also log to BillerResponseLog for the callback
    await this.prisma.billerResponseLog.create({
      data: {
        paymentId: payment.id,
        callType: 'PAYMENT',
        attemptNumber: 1,
        request: JSON.stringify(dto),
        response: JSON.stringify({ applied: result.applied, paymentState: result.paymentState }),
        receivedAt: now,
      },
    });

    return {
      callbackId: loggedCallback.id,
      outcome: result.applied ? BillerCallbackOutcome.APPLIED : BillerCallbackOutcome.IGNORED,
      ignoreReason: result.applied ? undefined : `Callback not applied, payment state: ${result.paymentState}`,
      paymentState: result.paymentState,
      applied: result.applied,
    };
  }
}
