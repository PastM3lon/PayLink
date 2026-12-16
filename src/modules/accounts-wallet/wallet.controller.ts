import {
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole, TopUpMethod } from '@prisma/client';
import Decimal from 'decimal.js';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { DomainError } from '../../shared/domain-error';
import { Roles } from '../../shared/auth/roles.decorator';
import {
  WalletBalanceResponseDto,
  WalletTransactionsResponseDto,
} from './wallet.dto';
import { WalletService } from './wallet.service';
import { TopUpRequestDto, TopUpResponseDto } from './top-up.dto';

interface WalletTransactionsQuery {
  page?: string;
  limit?: string;
}

function parsePositiveInteger(
  value: string | undefined,
  name: string,
  defaultValue: number,
): number {
  if (value === undefined) {
    return defaultValue;
  }

  if (!/^[1-9]\d*$/.test(value)) {
    throw new DomainError(
      'INVALID_PAGINATION',
      `${name} must be a positive integer`,
      HttpStatus.BAD_REQUEST,
      { field: name },
    );
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) {
    throw new DomainError(
      'INVALID_PAGINATION',
      `${name} must be a safe integer`,
      HttpStatus.BAD_REQUEST,
      { field: name },
    );
  }

  return parsed;
}

interface ParsedTopUpRequest {
  amount: Decimal;
  method: TopUpMethod;
  targetAccountId?: string;
}

function parseTopUpRequest(input: TopUpRequestDto): ParsedTopUpRequest {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new DomainError(
      'INVALID_TOP_UP_REQUEST',
      'A top-up request body is required',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (
    typeof input.amount !== 'string' ||
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(input.amount)
  ) {
    throw new DomainError(
      'INVALID_TOP_UP_AMOUNT',
      'Top-up amount must be provided as a decimal string',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (
    input.method !== TopUpMethod.SIMULATED_CARD &&
    input.method !== TopUpMethod.AGENT_CASH
  ) {
    throw new DomainError(
      'INVALID_TOP_UP_METHOD',
      'Top-up method is not supported',
      HttpStatus.BAD_REQUEST,
      { method: input.method },
    );
  }
  if (
    input.targetAccountId !== undefined &&
    (typeof input.targetAccountId !== 'string' ||
      input.targetAccountId.trim().length === 0)
  ) {
    throw new DomainError(
      'INVALID_TOP_UP_TARGET',
      'Target account ID must be a non-empty string',
      HttpStatus.BAD_REQUEST,
    );
  }

  return {
    amount: new Decimal(input.amount),
    method: input.method,
    targetAccountId: input.targetAccountId,
  };
}

@Controller('wallet')
@ApiTags('Wallet')
@ApiSecurity('X-Account-Id')
@Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  @ApiOperation({ summary: 'Get ledger-derived available and held balances' })
  @ApiOkResponse({ type: WalletBalanceResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async getWallet(
    @Req() request: AuthenticatedRequest,
  ): Promise<WalletBalanceResponseDto> {
    const accountId = this.getAccountId(request);
    const balance = await this.walletService.getBalance(accountId);
    return {
      availableBalance: balance.availableBalance.toFixed(2),
      heldBalance: balance.heldAmount.toFixed(2),
    };
  }

  @Get('transactions')
  @ApiOperation({ summary: 'List paginated wallet ledger entries' })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    minimum: 1,
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    minimum: 1,
    maximum: 100,
    example: 20,
  })
  @ApiOkResponse({ type: WalletTransactionsResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  async getTransactions(
    @Req() request: AuthenticatedRequest,
    @Query() query: WalletTransactionsQuery,
  ): Promise<WalletTransactionsResponseDto> {
    const accountId = this.getAccountId(request);
    const page = parsePositiveInteger(query.page, 'page', 1);
    const limit = parsePositiveInteger(query.limit, 'limit', 20);
    if (limit > 100) {
      throw new DomainError(
        'INVALID_PAGINATION',
        'limit must be between 1 and 100',
        HttpStatus.BAD_REQUEST,
        { field: 'limit' },
      );
    }

    const result = await this.walletService.getTransactions(
      accountId,
      page,
      limit,
    );
    return {
      ...result,
      entries: result.entries.map((entry) => ({
        ...entry,
        amount: entry.amount.toFixed(2),
        createdAt: entry.createdAt.toISOString(),
      })),
    };
  }

  @Post('top-ups')
  @ApiOperation({ summary: 'Add funds to a wallet' })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Unique key for safely retrying this exact top-up request',
    required: true,
  })
  @ApiBody({ type: TopUpRequestDto })
  @ApiCreatedResponse({ type: TopUpResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  async topUp(
    @Req() request: AuthenticatedRequest,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() input: TopUpRequestDto,
  ): Promise<TopUpResponseDto> {
    const actorAccountId = this.getAccountId(request);
    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.trim().length === 0
    ) {
      throw new DomainError(
        'MISSING_IDEMPOTENCY_KEY',
        'The Idempotency-Key header is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const parsed = parseTopUpRequest(input);
    const result = await this.walletService.topUp({
      actorAccountId,
      targetAccountId: parsed.targetAccountId,
      amount: parsed.amount,
      method: parsed.method,
      idempotencyKey,
    });
    return {
      topUpId: result.topUpId,
      ledgerEntryId: result.ledgerEntryId,
      walletId: result.walletId,
      amount: result.amount.toFixed(2),
      method: result.method,
      agentId: result.agentId,
      createdAt: result.createdAt.toISOString(),
    };
  }

  private getAccountId(request: AuthenticatedRequest): string {
    if (!request.account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account identity is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return request.account.id;
  }
}
