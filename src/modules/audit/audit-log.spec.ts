import { AuditActorType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLog } from './audit-log';
import type { AuditRecordInput } from './audit.types';

const ACCOUNT_ID = '00000000-0000-4000-8000-000000000001';
const WALLET_ID = '00000000-0000-4000-8000-000000000002';

function makeEntry(
  overrides: Partial<AuditRecordInput> = {},
): AuditRecordInput {
  return {
    actorType: AuditActorType.SYSTEM,
    actorId: null,
    action: 'ACCOUNT_RELEASED',
    reason: 'Release processed',
    subjectType: 'account',
    subjectId: ACCOUNT_ID,
    occurredAt: new Date('2026-12-13T12:00:00.000Z'),
    ...overrides,
  };
}

describe('AuditLog', () => {
  let prisma: PrismaService;
  let transaction: {
    auditRecord: { create: jest.Mock; findMany: jest.Mock };
    wallet: { findUnique: jest.Mock };
    payment: { findUnique: jest.Mock };
    topUp: { findUnique: jest.Mock };
  };
  let auditLog: AuditLog;

  beforeEach(() => {
    transaction = {
      auditRecord: {
        create: jest.fn().mockResolvedValue({ id: 'audit-id' }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      wallet: {
        findUnique: jest.fn().mockResolvedValue({ accountId: ACCOUNT_ID }),
      },
      payment: {
        findUnique: jest.fn().mockResolvedValue({ payerId: ACCOUNT_ID }),
      },
      topUp: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ wallet: { accountId: ACCOUNT_ID } }),
      },
    };
    prisma = {
      $transaction: jest.fn(
        (operation: (tx: typeof transaction) => Promise<unknown>) =>
          operation(transaction),
      ),
      auditRecord: transaction.auditRecord,
      wallet: transaction.wallet,
      payment: transaction.payment,
      topUp: transaction.topUp,
    } as unknown as PrismaService;
    auditLog = new AuditLog(prisma);
  });

  it('records an account owner by default in the caller transaction', async () => {
    const tx = transaction as never;
    await auditLog.record(makeEntry(), tx);

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(transaction.auditRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        subjectType: 'account',
        subjectId: ACCOUNT_ID,
        ownerAccountId: ACCOUNT_ID,
      }),
    });
  });

  it('derives wallet owners and accepts an explicit owner for system events', async () => {
    await auditLog.record(
      makeEntry({
        subjectType: 'wallet',
        subjectId: WALLET_ID,
      }),
      transaction as never,
    );
    expect(transaction.wallet.findUnique).toHaveBeenCalledWith({
      where: { id: WALLET_ID },
      select: { accountId: true },
    });
    expect(transaction.auditRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ ownerAccountId: ACCOUNT_ID }),
    });

    await auditLog.record(
      makeEntry({
        subjectType: 'payment',
        subjectId: '00000000-0000-4000-8000-000000000003',
        ownerAccountId: '00000000-0000-4000-8000-000000000004',
      }),
      transaction as never,
    );
    expect(transaction.auditRecord.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        ownerAccountId: '00000000-0000-4000-8000-000000000004',
      }),
    });
  });

  it('opens a transaction when no transaction client is provided', async () => {
    await auditLog.record(makeEntry());

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(transaction.auditRecord.create).toHaveBeenCalledTimes(1);
  });

  it('exposes owner-filtered and unfiltered read methods', async () => {
    await auditLog.listForOwner(ACCOUNT_ID);
    await auditLog.listAll();

    expect(transaction.auditRecord.findMany).toHaveBeenNthCalledWith(1, {
      where: { ownerAccountId: ACCOUNT_ID },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    });
    expect(transaction.auditRecord.findMany).toHaveBeenNthCalledWith(2, {
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    });
  });

  it('exposes read methods but no update or delete API', () => {
    const publicMethods = Object.getOwnPropertyNames(AuditLog.prototype)
      .filter((name) => name !== 'constructor')
      .sort();

    expect(publicMethods).toEqual(['listAll', 'listForOwner', 'record']);
    expect(publicMethods).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/update|delete/i),
      ]),
    );
  });
});
