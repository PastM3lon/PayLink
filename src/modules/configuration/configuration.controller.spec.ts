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
import { ConfigurationController } from './configuration.controller';
import { ConfigurationService } from './configuration.service';

@Controller('_configuration-role-probe')
class ConfigurationRoleProbeController {
  @Get()
  @Roles(AccountRole.ADMIN)
  get(): string {
    return 'admin';
  }
}

describe('Configuration administration endpoints', () => {
  let app: INestApplication;
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);
  const settings = [
    {
      key: 'fee.electricity.fixed_egp',
      value: '2.50',
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  ];
  const configuration = {
    list: jest.fn().mockResolvedValue(settings),
    getSetting: jest.fn().mockResolvedValue(settings[0]),
    update: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ConfigurationController,
        ConfigurationRoleProbeController,
      ],
      providers: [
        { provide: ConfigurationService, useValue: configuration },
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
    configuration.list.mockResolvedValue(settings);
    configuration.getSetting.mockResolvedValue(settings[0]);
    configuration.update.mockResolvedValue(settings[0]);
  });

  it('allows support to read configuration values', async () => {
    const support = {
      id: '00000000-0000-4000-8000-000000000003',
      role: AccountRole.SUPPORT,
    };
    accountFindUnique.mockResolvedValueOnce(support);

    await request(app.getHttpServer())
      .get('/configuration/fee.electricity.fixed_egp')
      .set('X-Account-Id', support.id)
      .expect(200)
      .expect({
        ...settings[0],
        updatedAt: settings[0].updatedAt.toISOString(),
      });
  });

  it('restricts edits to admins and records the acting admin ID', async () => {
    const support = {
      id: '00000000-0000-4000-8000-000000000004',
      role: AccountRole.SUPPORT,
    };
    accountFindUnique.mockResolvedValueOnce(support);
    await request(app.getHttpServer())
      .put('/configuration/fee.electricity.fixed_egp')
      .set('X-Account-Id', support.id)
      .send({ value: '3.00' })
      .expect(403);
    expect(configuration.update).not.toHaveBeenCalled();

    const admin = {
      id: '00000000-0000-4000-8000-000000000005',
      role: AccountRole.ADMIN,
    };
    accountFindUnique.mockResolvedValueOnce(admin);
    await request(app.getHttpServer())
      .put('/configuration/fee.electricity.fixed_egp')
      .set('X-Account-Id', admin.id)
      .send({ value: '3.00' })
      .expect(200)
      .expect({
        ...settings[0],
        updatedAt: settings[0].updatedAt.toISOString(),
      });

    expect(configuration.update).toHaveBeenCalledWith(
      'fee.electricity.fixed_egp',
      '3.00',
      admin.id,
    );
  });

  it('denies customer reads with the shared forbidden response', async () => {
    const customer = {
      id: '00000000-0000-4000-8000-000000000006',
      role: AccountRole.CUSTOMER,
    };
    accountFindUnique.mockResolvedValueOnce(customer);

    await request(app.getHttpServer())
      .get('/configuration')
      .set('X-Account-Id', customer.id)
      .expect(403)
      .expect({
        code: 'FORBIDDEN',
        message: 'The account role is not permitted to access this resource',
        details: null,
      });
  });
});
