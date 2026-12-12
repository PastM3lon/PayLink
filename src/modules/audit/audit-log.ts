import { Injectable } from '@nestjs/common';
import { AuditRecordInput } from './audit.types';

@Injectable()
export class AuditLog {
  /**
   * Persists an immutable audit record for a domain action.
   */
  record(_input: AuditRecordInput): Promise<void> {
    void _input;
    throw new Error('Not implemented: AuditLog.record');
  }
}
