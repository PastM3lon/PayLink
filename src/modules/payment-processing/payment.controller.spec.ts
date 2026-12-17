import { Controller, HttpStatus, INestApplication, Post } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccountRole, PaymentState } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountContext } from '../../shared/auth/account-context.guard';
import { ACCOUNT_UPGRADE_SERVICE } from '../../shared/auth/account-upgrade';
import { DomainExceptionFilter } from '../../shared/domain-exception.filter';
import { PaymentController } from './payment.controller';
import { PaymentFlowService } from './payment-flow.service';

@Controller('_payment-auth-test')
class AuthProbeController {
  @Post()
  probe(): string {
    return 'authorized';
  }
}

describe('POST /payments HTTP contract', () => {
  let app: INestApplication;
  const paymentFlow = {
    createPayment: jest.fn(),
    getPayment: jest.fn(),
  };
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentController, AuthProbeController],
      providers: [
        { provide: PaymentFlowService, useValue: paymentFlow },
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

  it('requires the Idempotency-Key header', async () => {
    accountFindUnique.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      role: AccountRole.CUSTOMER,
    });

    await request(app.getHttpServer())
      .post('/payments')
      .set('X-Account-Id', '00000000-0000-4000-8000-000000000001')
      .send({
        billerServiceId: '00000000-0000-4000-8000-000000000010',
        amount: '100.00',
        billInput: {},
      })
      .expect(HttpStatus.BAD_REQUEST);
  });

  it('returns only the caller own payment', async () => {
    accountFindUnique.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
      role: AccountRole.CUSTOMER,
    });
    paymentFlow.getPayment.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000020',
      reference: 'PAY-TEST',
      state: PaymentState.COMPLETED,
      amount: '100.00',
      fee: '2.50',
      total: '102.50',
      createdAt: '2026-12-17T12:00:00.000Z',
    });

    await request(app.getHttpServer())
      .get('/payments/PAY-TEST')
      .set('X-Account-Id', '00000000-0000-4000-8000-000000000001')
      .expect(HttpStatus.OK);

    expect(paymentFlow.getPayment).toHaveBeenCalledWith(
      'PAY-TEST',
      '00000000-0000-4000-8000-000000000001',
    );
  });
});
