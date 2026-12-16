import {
  CanActivate,
  ExecutionContext,
  Inject,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountRole } from '@prisma/client';
import { DomainError } from '../domain-error';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ACCOUNT_UPGRADE_SERVICE,
  AccountUpgradeService,
} from './account-upgrade';
import type { AuthenticatedRequest } from './authenticated-request';
import { PUBLIC_KEY } from './public.decorator';
import { ROLES_KEY } from './roles.decorator';

@Injectable()
export class AccountContext implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    @Inject(ACCOUNT_UPGRADE_SERVICE)
    private readonly accountUpgradeService: AccountUpgradeService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      PUBLIC_KEY,
      targets,
    );
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const accountId = request.headers['x-account-id'];
    if (typeof accountId !== 'string' || accountId.trim().length === 0) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'A valid X-Account-Id header is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const account = await this.prisma.account.findUnique({
      where: { id: accountId.trim() },
    });
    if (!account) {
      throw new DomainError(
        'UNAUTHENTICATED',
        'The account identified by X-Account-Id was not found',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const roles = this.reflector.getAllAndOverride<AccountRole[]>(
      ROLES_KEY,
      targets,
    );
    if (roles && !roles.includes(account.role)) {
      throw new DomainError(
        'FORBIDDEN',
        'The account role is not permitted to access this resource',
        HttpStatus.FORBIDDEN,
      );
    }

    request.account = await this.accountUpgradeService.upgradeIfEligible(
      account,
      new Date(),
    );
    return true;
  }
}
