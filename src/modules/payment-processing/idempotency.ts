import type { Payment } from '@prisma/client';
import type { Tx } from '../accounts-wallet';

export async function findPaymentReplay(
  tx: Tx,
  customerId: string,
  idempotencyKey: string,
): Promise<Payment | null> {
  const record = await tx.idempotencyRecord.findUnique({
    where: {
      customerId_idempotencyKey: {
        customerId,
        idempotencyKey,
      },
    },
    include: { payment: true },
  });

  return record?.payment ?? null;
}
