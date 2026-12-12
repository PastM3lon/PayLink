import { Body, Controller, Post } from '@nestjs/common';
import { Public } from '../../shared/auth/public.decorator';
import { AccountService } from './account.service';
import type { RegisterAccountDto } from './account.dto';

@Controller('accounts')
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Public()
  @Post()
  register(
    @Body() input: RegisterAccountDto,
  ): Promise<{ id: string }> {
    return this.accountService.register(input);
  }
}
