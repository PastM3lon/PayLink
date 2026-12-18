import { HttpStatus, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccountRole, BillerProtocol, FeeType } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountContext } from '../../shared/auth/account-context.guard';
import { ACCOUNT_UPGRADE_SERVICE } from '../../shared/auth/account-upgrade';
import { DomainError } from '../../shared/domain-error';
import { DomainExceptionFilter } from '../../shared/domain-exception.filter';
import { AdminBillerCatalogController } from './admin-biller-catalog.controller';
import { BillerAdminService } from './biller-admin.service';

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const CUSTOMER_ID = '00000000-0000-4000-8000-000000000002';
const SUPPORT_ID = '00000000-0000-4000-8000-000000000003';
const BILLER_ID = '00000000-0000-4000-8000-000000000101';
const SERVICE_ID = '00000000-0000-4000-8000-000000000201';

describe('Admin Biller Catalog HTTP contracts (US-06)', () => {
  let app: INestApplication;
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);
  const billerAdmin = {
    listAllBillers: jest.fn(),
    createBiller: jest.fn(),
    updateBiller: jest.fn(),
    disableBiller: jest.fn(),
    addService: jest.fn(),
    updateService: jest.fn(),
    disableService: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminBillerCatalogController],
      providers: [
        { provide: BillerAdminService, useValue: billerAdmin },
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
  });

  it('requires X-Account-Id and rejects CUSTOMER and SUPPORT accounts', async () => {
    await request(app.getHttpServer())
      .get('/admin/billers')
      .expect(HttpStatus.UNAUTHORIZED)
      .expect({
        code: 'UNAUTHENTICATED',
        message: 'A valid X-Account-Id header is required',
        details: null,
      });

    accountFindUnique.mockResolvedValueOnce({
      id: CUSTOMER_ID,
      role: AccountRole.CUSTOMER,
    });
    await request(app.getHttpServer())
      .get('/admin/billers')
      .set('X-Account-Id', CUSTOMER_ID)
      .expect(HttpStatus.FORBIDDEN)
      .expect({
        code: 'FORBIDDEN',
        message: 'The account role is not permitted to access this resource',
        details: null,
      });

    accountFindUnique.mockResolvedValueOnce({
      id: SUPPORT_ID,
      role: AccountRole.SUPPORT,
    });
    await request(app.getHttpServer())
      .post('/admin/billers')
      .set('X-Account-Id', SUPPORT_ID)
      .send({ name: 'Test' })
      .expect(HttpStatus.FORBIDDEN);
  });

  it('allows ADMIN to list, create, update, and disable billers and services', async () => {
    accountFindUnique.mockResolvedValue({
      id: ADMIN_ID,
      role: AccountRole.ADMIN,
    });

    const billerItem = {
      id: BILLER_ID,
      name: 'ElectroCo',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: true,
      services: [
        {
          id: SERVICE_ID,
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: '5.00',
          maxAmount: '10000.00',
          feeType: FeeType.FIXED,
          active: true,
        },
      ],
    };

    billerAdmin.listAllBillers.mockResolvedValueOnce([billerItem]);
    await request(app.getHttpServer())
      .get('/admin/billers')
      .set('X-Account-Id', ADMIN_ID)
      .expect(HttpStatus.OK)
      .expect([billerItem]);

    billerAdmin.createBiller.mockResolvedValueOnce(billerItem);
    await request(app.getHttpServer())
      .post('/admin/billers')
      .set('X-Account-Id', ADMIN_ID)
      .send({
        name: 'ElectroCo',
        protocol: BillerProtocol.REST_JSON,
        supportsLiveInquiry: true,
        supportsStatusQuery: true,
        isAsynchronous: false,
        services: billerItem.services,
      })
      .expect(HttpStatus.CREATED)
      .expect(billerItem);

    billerAdmin.updateBiller.mockResolvedValueOnce({
      ...billerItem,
      name: 'ElectroCo v2',
    });
    await request(app.getHttpServer())
      .patch(`/admin/billers/${BILLER_ID}`)
      .set('X-Account-Id', ADMIN_ID)
      .send({ name: 'ElectroCo v2' })
      .expect(HttpStatus.OK)
      .expect({ ...billerItem, name: 'ElectroCo v2' });

    billerAdmin.disableBiller.mockResolvedValueOnce({
      ...billerItem,
      active: false,
    });
    await request(app.getHttpServer())
      .post(`/admin/billers/${BILLER_ID}/disable`)
      .set('X-Account-Id', ADMIN_ID)
      .send({ reason: 'Maintenance' })
      .expect(HttpStatus.OK)
      .expect({ ...billerItem, active: false });

    billerAdmin.addService.mockResolvedValueOnce(billerItem.services[0]);
    await request(app.getHttpServer())
      .post(`/admin/billers/${BILLER_ID}/services`)
      .set('X-Account-Id', ADMIN_ID)
      .send(billerItem.services[0])
      .expect(HttpStatus.CREATED)
      .expect(billerItem.services[0]);

    billerAdmin.updateService.mockResolvedValueOnce({
      ...billerItem.services[0],
      minAmount: '10.00',
    });
    await request(app.getHttpServer())
      .patch(`/admin/billers/${BILLER_ID}/services/${SERVICE_ID}`)
      .set('X-Account-Id', ADMIN_ID)
      .send({ minAmount: '10.00' })
      .expect(HttpStatus.OK)
      .expect({ ...billerItem.services[0], minAmount: '10.00' });

    billerAdmin.disableService.mockResolvedValueOnce({
      ...billerItem.services[0],
      active: false,
    });
    await request(app.getHttpServer())
      .post(`/admin/billers/${BILLER_ID}/services/${SERVICE_ID}/disable`)
      .set('X-Account-Id', ADMIN_ID)
      .send({ reason: 'Retired' })
      .expect(HttpStatus.OK)
      .expect({ ...billerItem.services[0], active: false });

    billerAdmin.addService.mockRejectedValueOnce(
      new DomainError(
        'INVALID_BILLER_AMOUNT_RANGE',
        'Service minAmount cannot be below 5.00 EGP',
        HttpStatus.BAD_REQUEST,
        { field: 'minAmount', allowedMin: '5.00', allowedMax: '10000.00' },
      ),
    );
    await request(app.getHttpServer())
      .post(`/admin/billers/${BILLER_ID}/services`)
      .set('X-Account-Id', ADMIN_ID)
      .send({ ...billerItem.services[0], minAmount: '1.00' })
      .expect(HttpStatus.BAD_REQUEST)
      .expect({
        code: 'INVALID_BILLER_AMOUNT_RANGE',
        message: 'Service minAmount cannot be below 5.00 EGP',
        details: {
          field: 'minAmount',
          allowedMin: '5.00',
          allowedMax: '10000.00',
        },
      });
  });
});
