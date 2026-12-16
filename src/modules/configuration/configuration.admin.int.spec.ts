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
import { AuditLog } from '../audit';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from './index';

describe('Configuration administration (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auditLog: AuditLog;
  let configuration: ConfigurationService;
  let fixtures = createFixtureScope();
  let savedSetting:
    | { value: string; updatedBy: string; updatedAt: Date }
    | null
    | undefined;

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    auditLog = app.get(AuditLog);
    configuration = app.get(ConfigurationService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    savedSetting = undefined;
  });

  afterEach(async () => {
    const key = CONFIGURATION_KEYS.fees.electricityFixed;
    if (savedSetting !== undefined) {
      if (savedSetting) {
        await prisma.configurationSetting.update({
          where: { key },
          data: savedSetting,
        });
      } else {
        await prisma.configurationSetting.deleteMany({ where: { key } });
      }
      configuration.invalidate(key);
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets support read settings and admins update with atomic audit/cache refresh', async () => {
    const support = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.SUPPORT,
    );
    const admin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    const key = CONFIGURATION_KEYS.fees.electricityFixed;
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { id: true, value: true, updatedBy: true, updatedAt: true },
    });
    savedSetting = existing
      ? {
          value: existing.value,
          updatedBy: existing.updatedBy,
          updatedAt: existing.updatedAt,
        }
      : null;
    if (!existing) {
      const created = await prisma.configurationSetting.create({
        data: {
          key,
          value: '2.50',
          updatedBy: admin.accountId,
          updatedAt: new Date(),
        },
      });
      fixtures.configurationSettingIds.add(created.id);
    }
    configuration.invalidate(key);
    await expect(configuration.get(key)).resolves.toBe(
      existing?.value ?? '2.50',
    );

    const readResponse = await request(app.getHttpServer())
      .get(`/configuration/${key}`)
      .set('X-Account-Id', support.accountId)
      .expect(200);
    expect(readResponse.body).toMatchObject({ key });

    const updateResponse = await request(app.getHttpServer())
      .put(`/configuration/${key}`)
      .set('X-Account-Id', admin.accountId)
      .send({ value: '3.00' })
      .expect(200);
    expect(updateResponse.body).toMatchObject({ key, value: '3.00' });
    await expect(configuration.get(key)).resolves.toBe('3.00');

    const setting = await prisma.configurationSetting.findUniqueOrThrow({
      where: { key },
    });
    const audit = await prisma.auditRecord.findFirstOrThrow({
      where: {
        actorId: admin.accountId,
        action: 'CONFIGURATION_UPDATED',
        subjectType: 'configuration',
        subjectId: setting.id,
      },
    });
    expect(audit).toMatchObject({
      actorType: AuditActorType.ACCOUNT,
      actorId: admin.accountId,
      oldValue: existing?.value ?? '2.50',
      newValue: '3.00',
    });
    await expect(auditLog.listForOwner(admin.accountId)).resolves.toEqual([]);
  });
});
