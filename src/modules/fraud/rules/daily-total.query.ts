import { PaymentState } from '@prisma/client';
import Decimal from 'decimal.js';
import { cairoDayBounds } from '../../../shared/time';
import type { Tx } from '../../accounts-wallet';
import type { FraudContext } from '../fraud.types';

export async function getDailyBillTotal(
  context: FraudContext,
  tx: Tx,
): Promise<Decimal> {
  const { startUtc, endUtc } = cairoDayBounds(context.now);
  const where = {
    payerId: context.payerAccountId,
    createdAt: { gte: startUtc, lte: endUtc },
    state: {
      in: [
        PaymentState.COMPLETED,
        PaymentState.FUNDS_HELD,
        PaymentState.SENT_TO_BILLER,
        PaymentState.UNKNOWN,
      ],
    },
    ...(context.excludePaymentId
      ? { id: { not: context.excludePaymentId } }
      : {}),
  };
  const total = await tx.payment.aggregate({
    where,
    _sum: { amount: true },
  });

  return new Decimal(total._sum.amount?.toString() ?? '0');
}
