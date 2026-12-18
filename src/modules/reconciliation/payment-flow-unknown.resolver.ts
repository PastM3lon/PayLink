import { Injectable, Logger } from '@nestjs/common';
import { DomainError } from '../../shared/domain-error';
import { PaymentFlowService } from '../payment-processing';
import type {
  UnknownPaymentResolver,
  UnknownResolutionOutcome,
} from './reconciliation.types';

/**
 * Binds the UnknownPaymentResolver port to Payment Processing. Completing and
 * refunding go through the same life-cycle rules, ledger and audit records as
 * a status-query answer, and the customer gets the usual SMS.
 */
@Injectable()
export class PaymentFlowUnknownResolver implements UnknownPaymentResolver {
  private readonly logger = new Logger(PaymentFlowUnknownResolver.name);

  constructor(private readonly paymentFlow: PaymentFlowService) {}

  complete(reference: string, now: Date): Promise<UnknownResolutionOutcome> {
    return this.apply(reference, () =>
      this.paymentFlow.resolveStatusQuery(
        reference,
        'COMPLETED',
        'Confirmed by the biller settlement file',
        now,
      ),
    );
  }

  refund(
    reference: string,
    reason: string,
    now: Date,
  ): Promise<UnknownResolutionOutcome> {
    return this.apply(reference, () =>
      this.paymentFlow.resolveStatusQuery(reference, 'FAILED', reason, now),
    );
  }

  private async apply(
    reference: string,
    run: () => Promise<{ applied: boolean }>,
  ): Promise<UnknownResolutionOutcome> {
    try {
      const result = await run();
      return result.applied ? 'APPLIED' : 'NOT_APPLICABLE';
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.code === 'PAYMENT_STATE_CONFLICT'
      ) {
        // A retry or a callback settled it first. Nothing is left to do.
        return 'NOT_APPLICABLE';
      }
      this.logger.error(
        `Could not settle ${reference} from the settlement file: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return 'ERROR';
    }
  }
}
