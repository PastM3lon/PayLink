import type { BillerProtocol, Payment } from '@prisma/client';
import type { Tx } from '../accounts-wallet';

export type PaymentReplay = Payment & {
  requestFingerprint: string;
  billerProtocol?: BillerProtocol;
  isAsynchronous?: boolean;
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
    include: {
      payment: {
        include: {
          billerService: {
            select: {
              biller: {
                select: {
                  protocol: true,
                  isAsynchronous: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!record) {
    return null;
  }

  const { billerService, ...payment } = record.payment;
  return {
    ...payment,
    requestFingerprint: record.requestFingerprint,
    billerProtocol: billerService?.biller.protocol,
    isAsynchronous: billerService?.biller.isAsynchronous,
  };
}
