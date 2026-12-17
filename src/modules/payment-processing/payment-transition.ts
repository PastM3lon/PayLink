import { HttpStatus } from '@nestjs/common';
import { Prisma, PaymentState } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import {
  PaymentStateMachine,
  type AllowedPaymentAction,
  type PaymentAction,
} from './payment-state-machine';

export async function applyPaymentTransition(
  tx: Prisma.TransactionClient,
  paymentId: string,
  fromState: PaymentState,
  action: PaymentAction,
  occurredAt: Date,
  reason?: string,
  data: Prisma.PaymentUpdateManyMutationInput = {},
): Promise<AllowedPaymentAction> {
  const transition = new PaymentStateMachine(fromState).perform(
    action,
    occurredAt,
    reason,
  );
  if (!transition.ok) {
    throw new DomainError(
      'PAYMENT_STATE_CONFLICT',
      `Payment action "${action}" is not allowed from "${fromState}"`,
      HttpStatus.CONFLICT,
      { paymentId, fromState, action },
    );
  }

  const updated = await tx.payment.updateMany({
    where: { id: paymentId, state: fromState },
    data: { ...data, state: transition.toState },
  });
  if (updated.count !== 1) {
    throw new DomainError(
      'PAYMENT_STATE_CONFLICT',
      'Payment state changed before the transition was applied',
      HttpStatus.CONFLICT,
      { paymentId, fromState, action },
    );
  }

  await tx.paymentTransition.create({
    data: {
      paymentId,
      fromState: transition.fromState,
      toState: transition.toState,
      event: transition.event,
      reason: transition.reason,
      occurredAt: transition.occurredAt,
    },
  });

  return transition;
}
