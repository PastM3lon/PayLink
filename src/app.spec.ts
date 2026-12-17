import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './app.module';
import { configureOpenApi } from './openapi';

describe('GET /health', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureOpenApi(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 and { status: "ok" }', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok' });
  });

  it('serves Swagger UI and documents endpoint headers and shared errors', async () => {
    await request(app.getHttpServer())
      .get('/docs')
      .expect(200)
      .expect('Content-Type', /html/);

    const response = await request(app.getHttpServer())
      .get('/docs-json')
      .expect(200);
    const openApi = response.body as {
      paths: Record<
        string,
        Record<
          string,
          {
            security?: Record<string, string[]>[];
            parameters?: {
              name: string;
              in: string;
              required?: boolean;
            }[];
            requestBody?: {
              content: {
                'application/json': {
                  schema: { $ref?: string };
                };
              };
            };
            responses?: Record<
              string,
              {
                content?: {
                  'application/json'?: {
                    schema: { $ref?: string };
                  };
                };
              }
            >;
          }
        >
      >;
      components: {
        schemas: Record<string, { properties: Record<string, unknown> }>;
      };
    };

    const accountPost = openApi.paths['/accounts'].post;
    const accountBlockPost = openApi.paths['/accounts/{id}/block'].post;
    const accountUnblockPost = openApi.paths['/accounts/{id}/unblock'].post;
    const auditGet = openApi.paths['/audit-records'].get;
    const configurationGet = openApi.paths['/configuration/{key}'].get;
    const configurationListGet = openApi.paths['/configuration'].get;
    const configurationPut = openApi.paths['/configuration/{key}'].put;
    const walletGet = openApi.paths['/wallet'].get;
    const topUpPost = openApi.paths['/wallet/top-ups'].post;

    expect(accountPost.requestBody?.content['application/json'].schema.$ref)
      .toBe('#/components/schemas/RegisterAccountDto');
    expect(
      accountPost.responses?.['201'].content?.['application/json']?.schema
        .$ref,
    ).toBe('#/components/schemas/AccountCreatedResponseDto');
    expect(
      accountPost.responses?.['409'].content?.['application/json']?.schema
        .$ref,
    ).toBe('#/components/schemas/ApiErrorResponseDto');
    for (const operation of [
      accountBlockPost,
      accountUnblockPost,
      auditGet,
      configurationGet,
      configurationListGet,
      configurationPut,
    ]) {
      expect(
        operation.responses?.['401'].content?.['application/json']?.schema
          .$ref,
      ).toBe('#/components/schemas/ApiErrorResponseDto');
    }
    expect(openApi.paths['/wallet'].get.security).toContainEqual({
      'X-Account-Id': [],
    });
    expect(
      walletGet.responses?.['200'].content?.['application/json']?.schema.$ref,
    ).toBe('#/components/schemas/WalletBalanceResponseDto');
    expect(topUpPost.requestBody?.content['application/json'].schema.$ref).toBe(
      '#/components/schemas/TopUpRequestDto',
    );
    expect(topUpPost.parameters).toContainEqual(
      expect.objectContaining({
        name: 'Idempotency-Key',
        in: 'header',
        required: true,
      }),
    );
    expect(
      topUpPost.responses?.['201'].content?.['application/json']?.schema.$ref,
    ).toBe('#/components/schemas/TopUpResponseDto');
    expect(
      openApi.components.schemas.ApiErrorResponseDto.properties,
    ).toEqual(
      expect.objectContaining({
        code: expect.any(Object),
        message: expect.any(Object),
        details: expect.any(Object),
      }),
    );
  });
});
