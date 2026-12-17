import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AccountRole } from '@prisma/client';
import type { AuthenticatedRequest } from '../../shared/auth/authenticated-request';
import { Public } from '../../shared/auth/public.decorator';
import { Roles } from '../../shared/auth/roles.decorator';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { AccountService } from './account.service';
import {
  AccountBlockStateResponseDto,
  BlockAccountDto,
  AccountCreatedResponseDto,
  RegisterAccountDto,
} from './account.dto';
import { DomainError } from '../../shared/domain-error';
import { isAccountBlockReason } from './account-block-reason';

@Controller('accounts')
@ApiTags('Accounts')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Public()
  @Post()
  @ApiOperation({ summary: 'Register a new Basic customer account' })
  @ApiBody({ type: RegisterAccountDto })
  @ApiCreatedResponse({ type: AccountCreatedResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  register(
    @Body() input: RegisterAccountDto,
  ): Promise<AccountCreatedResponseDto> {
    return this.accountService.register(input);
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.OK)
  @Roles(AccountRole.SUPPORT, AccountRole.ADMIN)
  @ApiSecurity('X-Account-Id')
  @ApiOperation({ summary: 'Manually block a customer or agent account' })
  @ApiBody({ type: BlockAccountDto })
  @ApiOkResponse({ type: AccountBlockStateResponseDto })
  @ApiBadRequestResponse({ type: ApiErrorResponseDto })
  @ApiConflictResponse({ type: ApiErrorResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  async block(
    @Param('id') accountId: string,
    @Body() input: BlockAccountDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccountBlockStateResponseDto> {
    if (!isAccountBlockReason(input?.reason)) {
      throw new DomainError(
        'INVALID_BLOCK_REASON',
        'A supported account block reason is required',
        HttpStatus.BAD_REQUEST,
        { field: 'reason' },
      );
    }

    return this.accountService.block(
      accountId,
      input.reason,
      this.getActorId(request),
    );
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.OK)
  @Roles(AccountRole.SUPPORT, AccountRole.ADMIN)
  @ApiSecurity('X-Account-Id')
  @ApiOperation({ summary: 'Unblock an account and clear temporary blocks' })
  @ApiOkResponse({ type: AccountBlockStateResponseDto })
  @ApiForbiddenResponse({ type: ApiErrorResponseDto })
  @ApiNotFoundResponse({ type: ApiErrorResponseDto })
  @ApiUnauthorizedResponse({ type: ApiErrorResponseDto })
  unblock(
    @Param('id') accountId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccountBlockStateResponseDto> {
    return this.accountService.unblock(accountId, this.getActorId(request));
  }

  private getActorId(request: AuthenticatedRequest): string {
    if (!request.account?.id) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid account context is required',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return request.account.id;
  }
}
