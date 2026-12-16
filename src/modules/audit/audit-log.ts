import { Injectable } from '@nestjs/common';
import type { AuditRecord, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuditRecordInput } from './audit.types';

async function resolveOwnerAccountId(
  input: AuditRecordInput,
  tx: Prisma.TransactionClient,
): Promise<string | null> {
  if (input.subjectType === 'account') {
    return input.subjectId;
  }
  if (input.subjectType === 'wallet') {
    const wallet = await tx.wallet.findUnique({
      where: { id: input.subjectId },
      select: { accountId: true },
    });
    return wallet?.accountId ?? null;
  }
  if (input.subjectType === 'payment') {
    const payment = await tx.payment.findUnique({
      where: { id: input.subjectId },
      select: { payerId: true },
    });
    return payment?.payerId ?? null;
  }
  if (input.subjectType === 'top_up') {
    const topUp = await tx.topUp.findUnique({
      where: { id: input.subjectId },
      select: { wallet: { select: { accountId: true } } },
    });
    return topUp?.wallet.accountId ?? null;
  }
  return null;
}

@Injectable()
export class AuditLog {
  constructor(private readonly prisma: PrismaService) {}

  record(
    input: AuditRecordInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const persist = async (
      transaction: Prisma.TransactionClient,
    ): Promise<void> => {
      const ownerAccountId =
        input.ownerAccountId === undefined
          ? await resolveOwnerAccountId(input, transaction)
          : input.ownerAccountId;

      await transaction.auditRecord.create({
        data: {
          ...input,
          ownerAccountId,
        },
      });
    };

    return tx ? persist(tx) : this.prisma.$transaction(persist);
  }

  listAll(): Promise<AuditRecord[]> {
    return this.prisma.auditRecord.findMany({
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    });
  }

  listForOwner(ownerAccountId: string): Promise<AuditRecord[]> {
    return this.prisma.auditRecord.findMany({
      where: { ownerAccountId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    });
  }
}
