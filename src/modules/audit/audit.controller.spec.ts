import { Controller, Get, INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccountRole } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../../prisma/prisma.service';
import { ACCOUNT_UPGRADE_SERVICE } from '../../shared/auth/account-upgrade';
import { AccountContext } from '../../shared/auth/account-context.guard';
import { DomainExceptionFilter } from '../../shared/domain-exception.filter';
import { Roles } from '../../shared/auth/roles.decorator';
import { AuditController } from './audit.controller';
import { AuditLog } from './audit-log';

@Controller('_audit-role-probe')
class AuditRoleProbeController {
  @Get()
  @Roles(AccountRole.ADMIN)
  get(): string {
    return 'admin';
  }
}

describe('GET /audit-records', () => {
  let app: INestApplication;
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);
  const auditLog = {
    listAll: jest.fn().mockResolvedValue([]),
    listForOwner: jest.fn().mockResolvedValue([]),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AuditController, AuditRoleProbeController],
      providers: [
        { provide: AuditLog, useValue: auditLog },
        {
          provide: PrismaService,
          useValue: { account: { findUnique: accountFindUnique } },
        },
        {
          provide: ACCOUNT_UPGRADE_SERVICE,
          useValue: { upgradeIfEligible },
        },
        { provide: APP_FILTER, useClass: DomainExceptionFilter },
        { provide: APP_GUARD, useClass: AccountContext },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    auditLog.listAll.mockResolvedValue([]);
    auditLog.listForOwner.mockResolvedValue([]);
  });

  it.each([AccountRole.CUSTOMER, AccountRole.AGENT])(
    'limits %s audit records to the caller owner ID',
    async (role) => {
      const account = {
        id: '00000000-0000-4000-8000-000000000001',
        role,
      };
      accountFindUnique.mockResolvedValueOnce(account);

      await request(app.getHttpServer())
        .get('/audit-records')
        .set('X-Account-Id', account.id)
        .expect(200)
        .expect([]);

      expect(auditLog.listForOwner).toHaveBeenCalledWith(account.id);
      expect(auditLog.listAll).not.toHaveBeenCalled();
    },
  );

  it.each([AccountRole.SUPPORT, AccountRole.ADMIN])(
    'allows %s to read all audit records',
    async (role) => {
      const account = {
        id: '00000000-0000-4000-8000-000000000002',
        role,
      };
      accountFindUnique.mockResolvedValueOnce(account);

      await request(app.getHttpServer())
        .get('/audit-records')
        .set('X-Account-Id', account.id)
        .expect(200)
        .expect([]);

      expect(auditLog.listAll).toHaveBeenCalledTimes(1);
      expect(auditLog.listForOwner).not.toHaveBeenCalled();
    },
  );
});
