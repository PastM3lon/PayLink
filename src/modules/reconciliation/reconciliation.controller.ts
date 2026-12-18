import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { AccountRole, AuditActorType } from '@prisma/client';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import {
  formatFileDate,
  isFileDateFinished,
  parseFileDate,
} from './reconciliation-dates';
import { ReconciliationReportReader } from './reconciliation-report.reader';
import {
  ReconciliationReportResponseDto,
  ReconciliationRunResponseDto,
  SettlementFileResponseDto,
  UploadSettlementFileDto,
} from './reconciliation.dto';
import { ReconciliationService } from './reconciliation.service';
import { parseSettlementCsv } from './settlement-file.parser';

/**
 * US-26 AC-10: only an admin or a support employee can upload and open
 * settlement files and reconciliation reports. A customer or an agent gets 403
 * from the role guard before any of these methods run.
 */
@Controller('reconciliation')
@ApiTags('Reconciliation')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.ADMIN, AccountRole.SUPPORT)
@ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
@ApiForbiddenResponse({ type: ApiErrorResponseDto })
export class ReconciliationController {
  constructor(
    private readonly reconciliation: ReconciliationService,
    private readonly reader: ReconciliationReportReader,
    private readonly auditLog: AuditLog,
  ) {}

  @Post('settlement-files')
  @ApiOperation({
    summary: 'Upload a biller settlement file and reconcile it',
    description:
      'Compares the file with PayLink payments of that biller and day, settles the Unknown payments the file answers, and saves the report. A biller and date can be reconciled once.',
  })
  @ApiCreatedResponse({ type: ReconciliationRunResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  async upload(
    @Body() body: UploadSettlementFileDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReconciliationRunResponseDto> {
    const billerId = requireText(body?.billerId, 'billerId');
    const content = requireText(body?.content, 'content');
    const fileDate = requireFileDate(body?.fileDate, 'fileDate');
    const now = new Date();

    if (!isFileDateFinished(fileDate, now)) {
      throw new DomainError(
        'SETTLEMENT_DATE_NOT_FINISHED',
        'The settlement date must be a day that is already over in Egypt time',
        HttpStatus.BAD_REQUEST,
        { fileDate: formatFileDate(fileDate) },
      );
    }
    if (!(await this.reader.billerExists(billerId))) {
      throw new DomainError(
        'BILLER_NOT_FOUND',
        'Biller was not found',
        HttpStatus.NOT_FOUND,
        { billerId },
      );
    }

    const lines = parseSettlementCsv(content);
    const result = await this.reconciliation.reconcile({
      billerId,
      fileDate,
      lines,
      now,
    });

    if (result.status === 'ALREADY_RECONCILED') {
      throw new DomainError(
        'SETTLEMENT_FILE_ALREADY_RECONCILED',
        'A settlement file for this biller and date was already reconciled',
        HttpStatus.CONFLICT,
        { billerId, fileDate: formatFileDate(fileDate) },
      );
    }

    if (request.account) {
      await this.auditLog.record({
        actorType: AuditActorType.ACCOUNT,
        actorId: request.account.id,
        action: 'upload settlement file',
        reason: `Settlement file for ${formatFileDate(fileDate)}`,
        subjectType: 'settlement_file',
        subjectId: result.settlementFileId,
        ownerAccountId: null,
        occurredAt: now,
      });
    }

    return {
      settlementFileId: result.settlementFileId,
      differenceCount: result.differences.length,
      differences: result.differences.map((difference) => ({
        type: difference.type,
        paymentId: difference.paymentId ?? null,
        paymentReference: difference.paymentReference,
        paylinkAmount: difference.paylinkAmount?.toFixed(2) ?? null,
        fileAmount: difference.fileAmount?.toFixed(2) ?? null,
        paylinkState: difference.paylinkState ?? null,
      })),
      completed: result.resolutions.completed,
      refunded: result.resolutions.refunded,
    };
  }

  @Get('settlement-files')
  @ApiOperation({ summary: 'Open the settlement files received for a date' })
  @ApiQuery({ name: 'fileDate', example: '2026-12-10' })
  @ApiQuery({ name: 'billerId', required: false })
  @ApiOkResponse({ type: SettlementFileResponseDto, isArray: true })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  async getFiles(
    @Query('fileDate') fileDateText: string | undefined,
    @Query('billerId') billerId: string | undefined,
  ): Promise<SettlementFileResponseDto[]> {
    const fileDate = requireFileDate(fileDateText, 'fileDate');
    const files = await this.reader.findFiles(fileDate, billerId || undefined);
    if (files.length === 0) {
      throw notFound('SETTLEMENT_FILE_NOT_FOUND', 'No settlement file', fileDate, billerId);
    }
    return files;
  }

  @Get('reports')
  @ApiOperation({
    summary: 'Open the reconciliation report for a date',
    description: 'One report per biller, each with its list of differences.',
  })
  @ApiQuery({ name: 'fileDate', example: '2026-12-10' })
  @ApiQuery({ name: 'billerId', required: false })
  @ApiOkResponse({ type: ReconciliationReportResponseDto, isArray: true })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  async getReports(
    @Query('fileDate') fileDateText: string | undefined,
    @Query('billerId') billerId: string | undefined,
  ): Promise<ReconciliationReportResponseDto[]> {
    const fileDate = requireFileDate(fileDateText, 'fileDate');
    const reports = await this.reader.findReports(fileDate, billerId || undefined);
    if (reports.length === 0) {
      throw notFound('RECONCILIATION_REPORT_NOT_FOUND', 'No report', fileDate, billerId);
    }
    return reports;
  }
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(
      'INVALID_RECONCILIATION_REQUEST',
      `${field} is required`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return value.trim();
}

function requireFileDate(value: unknown, field: string): Date {
  const text = requireText(value, field);
  const date = parseFileDate(text);
  if (!date) {
    throw new DomainError(
      'INVALID_FILE_DATE',
      `${field} must be a real date written as YYYY-MM-DD`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return date;
}

function notFound(
  code: string,
  message: string,
  fileDate: Date,
  billerId: string | undefined,
): DomainError {
  return new DomainError(
    code,
    `${message} was found for this date`,
    HttpStatus.NOT_FOUND,
    { fileDate: formatFileDate(fileDate), ...(billerId ? { billerId } : {}) },
  );
}
