export interface AuditRecordInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  occurredAt: Date;
  metadata: Readonly<Record<string, unknown>>;
}
