import type { AuditActorType, Prisma } from '@prisma/client';

export interface AuditRecordInput {
  actorType: AuditActorType;
  actorId: string | null;
  action: string;
  reason: string;
  subjectType: string;
  subjectId: string;
  occurredAt: Date;
  ownerAccountId?: string | null;
  amount?: Prisma.Decimal | null;
  oldValue?: string | null;
  newValue?: string | null;
}
