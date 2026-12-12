import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AccountRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountContext } from './account-context.guard';
import { Public } from './public.decorator';
import { Roles } from './roles.decorator';

class AuthTestController {
  @Roles(AccountRole.ADMIN)
  protectedRoute(): void {}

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
  let guard: AccountContext;

  beforeEach(() => {
    findUnique = jest.fn();
    prisma = {
      account: {
        findUnique,
      },
    } as unknown as PrismaService;
    guard = new AccountContext(prisma, new Reflector());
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

    const deniedContext = contextFor(
      AuthTestController.prototype.protectedRoute,
      { headers: { 'x-account-id': account.id } },
    );
    findUnique.mockResolvedValue({
      ...account,
      role: AccountRole.CUSTOMER,
    });
    await expect(guard.canActivate(deniedContext)).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
      details: null,
    });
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
