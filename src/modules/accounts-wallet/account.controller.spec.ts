import {
  Controller,
  Get,
  HttpStatus,
  INestApplication,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AccountRole } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../../prisma/prisma.service';
import { AccountContext } from '../../shared/auth/account-context.guard';
import { DomainError } from '../../shared/domain-error';
import { DomainExceptionFilter } from '../../shared/domain-exception.filter';
import { Roles } from '../../shared/auth/roles.decorator';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { ACCOUNT_UPGRADE_SERVICE } from '../../shared/auth/account-upgrade';

@Controller('_auth-test')
class AuthProbeController {
  @Roles(AccountRole.ADMIN)
  @Get()
  probe(): string {
    return 'authorized';
  }
}

describe('POST /accounts HTTP contract', () => {
  let app: INestApplication;
  const accountService = {
    register: jest.fn(),
    block: jest.fn(),
    unblock: jest.fn(),
  };
  const accountFindUnique = jest.fn();
  const upgradeIfEligible = jest.fn(async (account) => account);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AccountController, AuthProbeController],
      providers: [
        { provide: AccountService, useValue: accountService },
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

  it('creates a public registration and returns only its account ID', async () => {
    accountService.register.mockResolvedValue({
      id: '00000000-0000-4000-8000-000000000001',
    });

    await request(app.getHttpServer())
      .post('/accounts')
      .send({ name: 'Customer', email: 'customer@example.com' })
      .expect(201)
      .expect({ id: '00000000-0000-4000-8000-000000000001' });

    expect(accountService.register).toHaveBeenCalledWith({
      name: 'Customer',
      email: 'customer@example.com',
    });
    expect(accountFindUnique).not.toHaveBeenCalled();
  });

  it('returns registration domain errors in the shared response shape', async () => {
    accountService.register.mockRejectedValue(
      new DomainError(
        'DUPLICATE_EMAIL',
        'An account with this email already exists',
        HttpStatus.CONFLICT,
        { field: 'email' },
      ),
    );

    await request(app.getHttpServer())
      .post('/accounts')
      .send({ name: 'Customer', email: 'customer@example.com' })
      .expect(409)
      .expect({
        code: 'DUPLICATE_EMAIL',
        message: 'An account with this email already exists',
        details: { field: 'email' },
      });
  });

  it('rejects customers and invalid or missing block reasons with shared errors', async () => {
    const customer = {
      id: '00000000-0000-4000-8000-000000000003',
      role: AccountRole.CUSTOMER,
    };
    accountFindUnique.mockResolvedValueOnce(customer);
    await request(app.getHttpServer())
      .post('/accounts/target-id/block')
      .set('X-Account-Id', customer.id)
      .send({ reason: 'SUSPECTED_FRAUD' })
      .expect(403)
      .expect({
        code: 'FORBIDDEN',
        message: 'The account role is not permitted to access this resource',
        details: null,
      });

    const support = {
      id: '00000000-0000-4000-8000-000000000004',
      role: AccountRole.SUPPORT,
    };
    accountFindUnique.mockResolvedValueOnce(support);
    await request(app.getHttpServer())
      .post('/accounts/target-id/block')
      .set('X-Account-Id', support.id)
      .send({ reason: 'NOT_ALLOWED' })
      .expect(400)
      .expect({
        code: 'INVALID_BLOCK_REASON',
        message: 'A supported account block reason is required',
        details: { field: 'reason' },
      });

    accountFindUnique.mockResolvedValueOnce(support);
    await request(app.getHttpServer())
      .post('/accounts/target-id/block')
      .set('X-Account-Id', support.id)
      .send({})
      .expect(400)
      .expect({
        code: 'INVALID_BLOCK_REASON',
        message: 'A supported account block reason is required',
        details: { field: 'reason' },
      });
    expect(accountService.block).not.toHaveBeenCalled();
  });

  it('allows support and admin to block and unblock accounts', async () => {
    const support = {
      id: '00000000-0000-4000-8000-000000000005',
      role: AccountRole.SUPPORT,
    };
    const targetId = '00000000-0000-4000-8000-000000000006';
    accountService.block.mockResolvedValue({ id: targetId, blocked: true });
    accountFindUnique.mockResolvedValueOnce(support);

    await request(app.getHttpServer())
      .post(`/accounts/${targetId}/block`)
      .set('X-Account-Id', support.id)
      .send({ reason: 'SUSPECTED_FRAUD' })
      .expect(200)
      .expect({ id: targetId, blocked: true });
    expect(accountService.block).toHaveBeenCalledWith(
      targetId,
      'SUSPECTED_FRAUD',
      support.id,
    );

    const admin = {
      id: '00000000-0000-4000-8000-000000000007',
      role: AccountRole.ADMIN,
    };
    accountService.unblock.mockResolvedValue({ id: targetId, blocked: false });
    accountFindUnique.mockResolvedValueOnce(admin);
    await request(app.getHttpServer())
      .post(`/accounts/${targetId}/unblock`)
      .set('X-Account-Id', admin.id)
      .expect(200)
      .expect({ id: targetId, blocked: false });
    expect(accountService.unblock).toHaveBeenCalledWith(targetId, admin.id);
  });

  it('returns structured 401 and 403 errors for protected routes', async () => {
    await request(app.getHttpServer())
      .get('/_auth-test')
      .expect(401)
      .expect({
        code: 'UNAUTHENTICATED',
        message: 'A valid X-Account-Id header is required',
        details: null,
      });

    accountFindUnique.mockResolvedValueOnce(null);
    await request(app.getHttpServer())
      .get('/_auth-test')
      .set('X-Account-Id', 'unknown-account')
      .expect(401)
      .expect({
        code: 'UNAUTHENTICATED',
        message: 'The account identified by X-Account-Id was not found',
        details: null,
      });

    accountFindUnique.mockResolvedValueOnce({
      id: '00000000-0000-4000-8000-000000000002',
      role: AccountRole.CUSTOMER,
    });
    await request(app.getHttpServer())
      .get('/_auth-test')
      .set('X-Account-Id', '00000000-0000-4000-8000-000000000002')
      .expect(403)
      .expect({
        code: 'FORBIDDEN',
        message: 'The account role is not permitted to access this resource',
        details: null,
      });
  });
});
