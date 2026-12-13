import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ACCOUNT_UPGRADE_SERVICE } from './account-upgrade';
import type { AccountUpgradeService } from './account-upgrade';
import { AccountContext } from './account-context.guard';
import { Public } from './public.decorator';
import { Roles } from './roles.decorator';

class AuthTestController {
  @Roles(AccountRole.ADMIN)
  protectedRoute(): void {}

  @Roles(AccountRole.CUSTOMER)
  customerRoute(): void {}

  @Public()
  publicRoute(): void {}
}

function contextFor(
  handler: () => void,
  request: Record<string, unknown>,
): ExecutionContext {
  return {
    getClass: () => AuthTestController,
    getHandler: () => handler,
    getArgs: () => [request, {}, () => undefined],
    getArgByIndex: (index: number) => [request, {}, () => undefined][index],
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
      getNext: () => () => undefined,
    }),
    switchToRpc: () => ({
      getData: () => undefined,
      getContext: () => undefined,
    }),
    switchToWs: () => ({
      getData: () => undefined,
      getClient: () => undefined,
      getPattern: () => undefined,
    }),
    getType: () => 'http',
  } as ExecutionContext;
}

describe('AccountContext', () => {
  const account = {
    id: '00000000-0000-4000-8000-000000000001',
    role: AccountRole.ADMIN,
  };
  let prisma: PrismaService;
  let findUnique: jest.Mock;
  let upgradeIfEligible: jest.Mock;
  let guard: AccountContext;

  beforeEach(() => {
    findUnique = jest.fn();
    prisma = {
      account: {
        findUnique,
      },
    } as unknown as PrismaService;
    upgradeIfEligible = jest.fn(async (value) => value);
    const accountUpgradeService: AccountUpgradeService = {
      upgradeIfEligible,
    };
    expect(ACCOUNT_UPGRADE_SERVICE).toBeDefined();
    guard = new AccountContext(prisma, new Reflector(), accountUpgradeService);
  });

  it('rejects a missing account ID with an authentication error', async () => {
    const request = { headers: {} };

    await expect(
      guard.canActivate(contextFor(AuthTestController.prototype.protectedRoute, request)),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHENTICATED',
      details: null,
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('rejects an unknown account ID', async () => {
    findUnique.mockResolvedValue(null);

    await expect(
      guard.canActivate(
        contextFor(AuthTestController.prototype.protectedRoute, {
          headers: { 'x-account-id': 'unknown-id' },
        }),
      ),
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'UNAUTHENTICATED',
    });
  });

  it('attaches a known account and rejects roles that are not allowed', async () => {
    findUnique.mockResolvedValue(account);
    const request = { headers: { 'x-account-id': account.id } };

    await expect(
      guard.canActivate(
        contextFor(AuthTestController.prototype.protectedRoute, request),
      ),
    ).resolves.toBe(true);
    expect(request).toHaveProperty('account', account);
    expect(upgradeIfEligible).toHaveBeenCalledWith(
      account,
      expect.any(Date),
    );

    const deniedContext = contextFor(
      AuthTestController.prototype.protectedRoute,
      { headers: { 'x-account-id': account.id } },
    );
    findUnique.mockResolvedValue({
      ...account,
      role: AccountRole.CUSTOMER,
    });
    upgradeIfEligible.mockClear();
    await expect(guard.canActivate(deniedContext)).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
      details: null,
    });
    expect(upgradeIfEligible).not.toHaveBeenCalled();
  });

  it('attaches the upgraded account before continuing to route handlers', async () => {
    const basicAccount = { ...account, role: AccountRole.CUSTOMER };
    const upgradedAccount = {
      ...basicAccount,
      verificationLevel: 'VERIFIED',
    };
    findUnique.mockResolvedValue(basicAccount);
    upgradeIfEligible.mockResolvedValue(upgradedAccount);
    const request = { headers: { 'x-account-id': account.id } };

    await expect(
      guard.canActivate(
        contextFor(AuthTestController.prototype.customerRoute, request),
      ),
    ).resolves.toBe(true);

    expect(request).toHaveProperty('account', upgradedAccount);
  });

  it('allows public routes without loading an account', async () => {
    await expect(
      guard.canActivate(
        contextFor(AuthTestController.prototype.publicRoute, { headers: {} }),
      ),
    ).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });
});
