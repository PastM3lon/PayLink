import { INestApplication } from '@nestjs/common';
import { AccountRole, AuditActorType } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  createFixtureScope,
  createTestAccount,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { AuditLog } from './audit-log';

describe('Audit record ownership and access (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auditLog: AuditLog;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    auditLog = app.get(AuditLog);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('makes a system-written account release visible only to its owner', async () => {
    const owner = await createTestAccount(prisma, fixtures);
    const otherOwner = await createTestAccount(prisma, fixtures);
    const support = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.SUPPORT,
    );
    const occurredAt = new Date();

    await auditLog.record({
      actorType: AuditActorType.SYSTEM,
      actorId: null,
      action: 'ACCOUNT_RELEASED',
      reason: 'Release processed',
      subjectType: 'account',
      subjectId: owner.accountId,
      occurredAt,
    });
    await auditLog.record({
      actorType: AuditActorType.SYSTEM,
      actorId: null,
      action: 'ACCOUNT_RELEASED',
      reason: 'Another account release',
      subjectType: 'account',
      subjectId: otherOwner.accountId,
      occurredAt: new Date(occurredAt.getTime() - 1),
    });

    const ownerRecord = await prisma.auditRecord.findFirstOrThrow({
      where: {
        subjectType: 'account',
        subjectId: owner.accountId,
        action: 'ACCOUNT_RELEASED',
      },
    });
    expect(ownerRecord.ownerAccountId).toBe(owner.accountId);

    const ownerResponse = await request(app.getHttpServer())
      .get('/audit-records')
      .set('X-Account-Id', owner.accountId)
      .expect(200);
    expect(ownerResponse.body).toHaveLength(1);
    expect(ownerResponse.body[0]).toMatchObject({
      actorType: AuditActorType.SYSTEM,
      action: 'ACCOUNT_RELEASED',
      ownerAccountId: owner.accountId,
    });

    const supportResponse = await request(app.getHttpServer())
      .get('/audit-records')
      .set('X-Account-Id', support.accountId)
      .expect(200);
    const visibleReleases = supportResponse.body
      .filter(
        (record: { action: string }) => record.action === 'ACCOUNT_RELEASED',
      )
      .map((record: { subjectId: string }) => record.subjectId);
    expect(visibleReleases).toEqual(
      expect.arrayContaining([owner.accountId, otherOwner.accountId]),
    );
  });
});
