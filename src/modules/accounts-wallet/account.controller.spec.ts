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
  const accountService = { register: jest.fn() };
  const accountFindUnique = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AccountController, AuthProbeController],
      providers: [
        { provide: AccountService, useValue: accountService },
        {
          provide: PrismaService,
          useValue: { account: { findUnique: accountFindUnique } },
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
