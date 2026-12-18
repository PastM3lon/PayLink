import { Controller, Get, HttpStatus, Req } from '@nestjs/common';
import { AccountRole } from '@prisma/client';
import {
  ApiOkResponse,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { AuditLog } from './audit-log';
import { AuditRecordResponseDto } from './audit.dto';

@Controller('audit-records')
@ApiTags('Audit')
@ApiSecurity('X-Account-Id')
@Roles(
  AccountRole.CUSTOMER,
  AccountRole.AGENT,
  AccountRole.SUPPORT,
  AccountRole.ADMIN,
)
export class AuditController {
  constructor(private readonly auditLog: AuditLog) {}

  @Get()
  @ApiOkResponse({ type: AuditRecordResponseDto, isArray: true })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  async list(
    @Req() request: AuthenticatedRequest,
  ): Promise<AuditRecordResponseDto[]> {
    const account = request.account;
    if (!account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account context is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const records =
      account.role === AccountRole.ADMIN ||
      account.role === AccountRole.SUPPORT
        ? await this.auditLog.listAll()
        : await this.auditLog.listForOwner(account.id);

    return records.map((record) => ({
      id: record.id,
      actorType: record.actorType,
      actorId: record.actorId,
      action: record.action,
      reason: record.reason,
      subjectType: record.subjectType,
      subjectId: record.subjectId,
      ownerAccountId: record.ownerAccountId,
      amount: record.amount?.toString() ?? null,
      oldValue: record.oldValue,
      newValue: record.newValue,
      occurredAt: record.occurredAt,
    }));
  }
}
