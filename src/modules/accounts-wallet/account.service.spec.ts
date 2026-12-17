import { AccountRole, Prisma, VerificationLevel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLog } from '../audit';
import { ConfigurationService } from '../configuration/configuration.service';
import { AccountService } from './account.service';

describe('AccountService.register', () => {
  const account = {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'New Customer',
    email: 'new@example.com',
    role: AccountRole.CUSTOMER,
    verificationLevel: VerificationLevel.BASIC,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    wallet: {
      id: '00000000-0000-4000-8000-000000000002',
    },
  };
  let transaction: {
    account: { create: jest.Mock };
  };
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let auditLog: AuditLog;
  let service: AccountService;

  beforeEach(() => {
    transaction = {
      account: { create: jest.fn().mockResolvedValue(account) },
    };
    prisma = {
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) =>
        callback(transaction),
      ),
    } as unknown as PrismaService;
    configuration = {} as ConfigurationService;
    auditLog = { record: jest.fn() } as unknown as AuditLog;
    service = new AccountService(prisma, configuration, auditLog);
  });

  it('creates a normalized Basic customer and wallet within one transaction', async () => {
    await expect(
      service.register({ name: 'New Customer', email: ' New@Example.com ' }),
    ).resolves.toEqual({ id: account.id });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.account.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'new@example.com',
          role: AccountRole.CUSTOMER,
          verificationLevel: VerificationLevel.BASIC,
          wallet: { create: expect.any(Object) },
        }),
        include: { wallet: true },
      }),
    );
    const createData = transaction.account.create.mock.calls[0][0].data;
    expect(createData.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(createData.createdAt).toBeInstanceOf(Date);
    expect(createData.createdAt.toISOString()).toMatch(/Z$/);
    expect(createData.wallet.create.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('maps a concurrent email unique-key conflict to a duplicate error', async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      { code: 'P2002', clientVersion: 'test', meta: { target: ['email'] } },
    );
    (prisma.$transaction as jest.Mock).mockRejectedValue(conflict);

    await expect(
      service.register({ name: 'New Customer', email: 'new@example.com' }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_EMAIL', statusCode: 409 });
  });
});
