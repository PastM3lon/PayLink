import { Controller, Get, Query, Req } from '@nestjs/common';
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Roles } from '../../shared/auth/roles.decorator';
import { WalletService } from './wallet.service';

@Controller('wallet')
@Roles(AccountRole.CUSTOMER, AccountRole.AGENT)
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  getWallet(@Req() _request: AuthenticatedRequest): Promise<unknown> {
    void _request;
    throw new Error('Not implemented: WalletController.getWallet');
  }

  @Get('transactions')
  getTransactions(
    @Req() _request: AuthenticatedRequest,
    @Query() _query: Record<string, string | undefined>,
  ): Promise<unknown> {
    void _request;
    void _query;
    throw new Error('Not implemented: WalletController.getTransactions');
  }
}
