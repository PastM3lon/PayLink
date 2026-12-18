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
import { BillerCatalogController } from './biller-catalog.controller';
import { BillerCatalogService } from './biller-catalog.service';
import { InquiryController } from './inquiry.controller';

describe('BillerCatalog & Inquiry HTTP contracts', () => {
  let app: INestApplication;
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);
  const catalogService = {
    listBillers: jest.fn(),
    runLiveInquiry: jest.fn(),
    previewFee: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BillerCatalogController, InquiryController],
      providers: [
        { provide: BillerCatalogService, useValue: catalogService },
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

  it('requires X-Account-Id and rejects non-customer/non-agent roles', async () => {
    await request(app.getHttpServer())
      .get('/billers')
      .expect(HttpStatus.UNAUTHORIZED)
      .expect((res) => {
        expect(res.body).toEqual({
          code: 'UNAUTHENTICATED',
          message: expect.any(String),
          details: null,
        });
      });

    accountFindUnique.mockResolvedValueOnce({
      id: '00000000-0000-4000-8000-000000000099',
      role: AccountRole.SUPPORT,
    });

    await request(app.getHttpServer())
      .get('/billers')
      .set('X-Account-Id', '00000000-0000-4000-8000-000000000099')
      .expect(HttpStatus.FORBIDDEN)
      .expect((res) => {
        expect(res.body).toEqual({
          code: 'FORBIDDEN',
          message: expect.any(String),
          details: null,
        });
      });
  });

  it('lists active billers for customer and supports supportsLiveInquiry query parameter', async () => {
    const customerId = '00000000-0000-4000-8000-000000000001';
    accountFindUnique.mockResolvedValue({
      id: customerId,
      role: AccountRole.CUSTOMER,
    });
    const catalog = [
      {
        id: 'b1',
        name: 'ElectroCo',
        protocol: BillerProtocol.REST_JSON,
        supportsLiveInquiry: true,
        supportsStatusQuery: true,
        isAsynchronous: false,
        services: [
          {
            id: 's1',
            name: 'electricity',
            requiredFields: ['meterNumber'],
            minAmount: '5.00',
            maxAmount: '10000.00',
            feeType: FeeType.FIXED,
          },
        ],
      },
    ];
    catalogService.listBillers.mockResolvedValue(catalog);

    await request(app.getHttpServer())
      .get('/billers')
      .set('X-Account-Id', customerId)
      .expect(HttpStatus.OK)
      .expect(catalog);
    expect(catalogService.listBillers).toHaveBeenCalledWith({
      supportsLiveInquiry: undefined,
    });

    await request(app.getHttpServer())
      .get('/billers?supportsLiveInquiry=true')
      .set('X-Account-Id', customerId)
      .expect(HttpStatus.OK);
    expect(catalogService.listBillers).toHaveBeenCalledWith({
      supportsLiveInquiry: true,
    });

    await request(app.getHttpServer())
      .get('/billers?supportsLiveInquiry=maybe')
      .set('X-Account-Id', customerId)
      .expect(HttpStatus.BAD_REQUEST)
      .expect({
        code: 'INVALID_QUERY_PARAMETER',
        message: 'supportsLiveInquiry must be "true" or "false"',
        details: { field: 'supportsLiveInquiry' },
      });
  });

  it('routes POST /inquiries and POST /inquiries/preview and formats DomainError responses', async () => {
    const agentId = '00000000-0000-4000-8000-000000000002';
    accountFindUnique.mockResolvedValue({
      id: agentId,
      role: AccountRole.AGENT,
    });

    const inquiryResponse = {
      inquiryId: 'inq-1',
      billerServiceId: 'svc-1',
      amount: '350.00',
      fee: '2.50',
      total: '352.50',
      currency: 'EGP',
      customerName: 'Demo Customer',
      isPromotional: false,
    };
    catalogService.runLiveInquiry.mockResolvedValueOnce(inquiryResponse);

    await request(app.getHttpServer())
      .post('/inquiries')
      .set('X-Account-Id', agentId)
      .send({
        billerServiceId: 'svc-1',
        billInput: { meterNumber: 'MTR-1' },
      })
      .expect(HttpStatus.CREATED)
      .expect(inquiryResponse);

    catalogService.runLiveInquiry.mockRejectedValueOnce(
      new DomainError(
        'LIVE_INQUIRY_NOT_SUPPORTED',
        'Biller "NetCo" does not support live inquiry',
        HttpStatus.BAD_REQUEST,
        { billerServiceId: 'svc-netco' },
      ),
    );

    await request(app.getHttpServer())
      .post('/inquiries')
      .set('X-Account-Id', agentId)
      .send({
        billerServiceId: 'svc-netco',
        billInput: { internetAccountNumber: 'NET-1' },
      })
      .expect(HttpStatus.BAD_REQUEST)
      .expect({
        code: 'LIVE_INQUIRY_NOT_SUPPORTED',
        message: 'Biller "NetCo" does not support live inquiry',
        details: { billerServiceId: 'svc-netco' },
      });

    const previewResponse = {
      billerServiceId: 'svc-topup',
      amount: '50.00',
      fee: '1.00',
      total: '51.00',
      currency: 'EGP',
      isPromotional: false,
    };
    catalogService.previewFee.mockResolvedValueOnce(previewResponse);

    await request(app.getHttpServer())
      .post('/inquiries/preview')
      .set('X-Account-Id', agentId)
      .send({
        billerServiceId: 'svc-topup',
        amount: '50.00',
      })
      .expect(HttpStatus.OK)
      .expect(previewResponse);
  });
});
