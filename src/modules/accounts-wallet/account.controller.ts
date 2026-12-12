import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../shared/auth/public.decorator';
import { ApiErrorResponseDto } from '../../shared/api-error.dto';
import { AccountService } from './account.service';
import {
  AccountCreatedResponseDto,
  RegisterAccountDto,
} from './account.dto';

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
}
