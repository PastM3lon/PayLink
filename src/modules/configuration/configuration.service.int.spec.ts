import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
} from '../../test-utils/paylink.fixtures';
import { ConfigurationModule } from './configuration.module';
import { ConfigurationService } from './configuration.service';

describe('ConfigurationService MySQL integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let fixtures = createFixtureScope();

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigurationModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    configuration = app.get(ConfigurationService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    configuration.invalidate();
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('refreshes a cached setting after invalidate following a database update', async () => {
    const account = await createTestAccount(prisma, fixtures);
    const key = `test.configuration.duration.${randomUUID()}`;
    const setting = await prisma.configurationSetting.create({
      data: {
        key,
        value: '5',
        updatedBy: account.accountId,
        updatedAt: new Date(),
      },
    });
    fixtures.configurationSettingIds.add(setting.id);

    await expect(configuration.getDuration(key)).resolves.toBe(5);
    await prisma.configurationSetting.update({
      where: { key },
      data: { value: '6', updatedAt: new Date() },
    });

    await expect(configuration.getDuration(key)).resolves.toBe(5);
    configuration.invalidate(key);
    await expect(configuration.getDuration(key)).resolves.toBe(6);
  });
});
