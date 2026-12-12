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
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { DomainError } from '../../shared/domain-error';
import { Roles } from '../../shared/auth/roles.decorator';
import { WalletService } from './wallet.service';
import type { TopUpRequestDto } from './top-up.dto';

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

@Controller('wallet')
@Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  async getWallet(
    @Req() request: AuthenticatedRequest,
  ): Promise<{ availableBalance: string; heldBalance: string }> {
    const accountId = this.getAccountId(request);
    const balance = await this.walletService.getBalance(accountId);
    return {
      availableBalance: balance.availableBalance.toFixed(2),
      heldBalance: balance.heldAmount.toFixed(2),
    };
  }

  @Get('transactions')
  async getTransactions(
    @Req() request: AuthenticatedRequest,
    @Query() query: WalletTransactionsQuery,
  ): Promise<{
    entries: {
      id: string;
      type: string;
      amount: string;
      reason: string;
      createdAt: string;
      paymentId: string | null;
      topUpId: string | null;
    }[];
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  }> {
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
  topUp(
    @Req() _request: AuthenticatedRequest,
    @Headers('idempotency-key') _idempotencyKey: string | undefined,
    @Body() _input: TopUpRequestDto,
  ): Promise<unknown> {
    void _request;
    void _idempotencyKey;
    void _input;
    throw new Error('Not implemented: WalletController.topUp');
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
