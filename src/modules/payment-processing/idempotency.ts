import type { Payment } from '@prisma/client';
import type { Tx } from '../accounts-wallet';

export type PaymentReplay = Payment & {
  requestFingerprint: string;
};

export async function findPaymentReplay(
  tx: Tx,
  customerId: string,
  idempotencyKey: string,
): Promise<PaymentReplay | null> {
  const record = await tx.idempotencyRecord.findUnique({
    where: {
      customerId_idempotencyKey: {
        customerId,
        idempotencyKey,
      },
    },
    include: { payment: true },
  });

  return record
    ? {
        ...record.payment,
        requestFingerprint: record.requestFingerprint,
      }
    : null;
}
