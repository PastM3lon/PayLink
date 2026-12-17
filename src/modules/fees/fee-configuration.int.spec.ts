import { INestApplication } from '@nestjs/common';
import { AccountRole, BillerProtocol } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';
import {
  createFixtureScope,
  createTestAccount,
  resetTestDatabase,
} from '../../../test/paylink.fixtures';
import { FeeCalculator } from './fee-calculator';

interface SavedSetting {
  value: string;
  updatedBy: string;
  updatedAt: Date;
}

describe('Configuration-backed fees (MySQL)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let configuration: ConfigurationService;
  let feeCalculator: FeeCalculator;
  let fixtures = createFixtureScope();
  let savedSettings = new Map<string, SavedSetting | null>();
  let adminId: string;

  jest.setTimeout(30_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    configuration = app.get(ConfigurationService);
    feeCalculator = app.get(FeeCalculator);
  });

  beforeEach(async () => {
    fixtures = createFixtureScope();
    savedSettings = new Map<string, SavedSetting | null>();
    const admin = await createTestAccount(
      prisma,
      fixtures,
      AccountRole.ADMIN,
    );
    adminId = admin.accountId;
    await ensureSetting(
      CONFIGURATION_KEYS.fees.electricityFixed,
      '2.50',
    );
    await ensureSetting(
      CONFIGURATION_KEYS.system.timeZone,
      'Africa/Cairo',
    );
  });

  afterEach(async () => {
    for (const [key, saved] of savedSettings) {
      if (saved) {
        await prisma.configurationSetting.update({
          where: { key },
          data: saved,
        });
      } else {
        await prisma.configurationSetting.deleteMany({ where: { key } });
      }
      configuration.invalidate(key);
    }

    if (fixtures.billerIds.size > 0) {
      await prisma.promotion.deleteMany({
        where: { billerId: { in: [...fixtures.billerIds] } },
      });
    }
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('uses an admin fee update on the next calculation without restarting', async () => {
    const key = CONFIGURATION_KEYS.fees.electricityFixed;
    await ensureSetting(key, '2.50');
    await configuration.update(key, '3.75', adminId);

    const quote = await feeCalculator.calculate(
      randomUUID(),
      'electricity',
      '350.00',
      new Date('2026-12-17T10:00:00.000Z'),
    );

    expect(quote.fee.toFixed(2)).toBe('3.75');
    expect(quote.total.toFixed(2)).toBe('353.75');
  });

  it('uses inclusive promotion dates in the configured time zone', async () => {
    const timeZoneKey = CONFIGURATION_KEYS.system.timeZone;
    await ensureSetting(timeZoneKey, 'Africa/Cairo');
    await configuration.update(timeZoneKey, 'Africa/Cairo', adminId);
    const biller = await prisma.biller.create({
      data: {
        name: `Fee promotion test ${randomUUID()}`,
        protocol: BillerProtocol.REST_JSON,
        active: true,
        supportsLiveInquiry: false,
        supportsStatusQuery: true,
        isAsynchronous: false,
      },
    });
    fixtures.billerIds.add(biller.id);
    await prisma.promotion.create({
      data: {
        billerId: biller.id,
        startDate: new Date('2026-12-10T00:00:00.000Z'),
        endDate: new Date('2026-12-15T00:00:00.000Z'),
      },
    });

    const atStart = await feeCalculator.calculate(
      biller.id,
      'electricity',
      '350.00',
      new Date('2026-12-09T22:30:00.000Z'),
    );
    const atEnd = await feeCalculator.calculate(
      biller.id,
      'electricity',
      '350.00',
      new Date('2026-12-15T21:30:00.000Z'),
    );
    const afterEnd = await feeCalculator.calculate(
      biller.id,
      'electricity',
      '350.00',
      new Date('2026-12-15T22:30:00.000Z'),
    );

    expect(atStart.fee.toFixed(2)).toBe('0.00');
    expect(atStart.isPromotional).toBe(true);
    expect(atEnd.fee.toFixed(2)).toBe('0.00');
    expect(atEnd.isPromotional).toBe(true);
    expect(afterEnd.fee.toFixed(2)).toBe('2.50');
    expect(afterEnd.isPromotional).toBe(false);
  });

  async function ensureSetting(key: string, defaultValue: string): Promise<void> {
    const existing = await prisma.configurationSetting.findUnique({
      where: { key },
      select: { value: true, updatedBy: true, updatedAt: true },
    });
    if (!savedSettings.has(key)) {
      savedSettings.set(key, existing);
    }
    if (!existing) {
      const created = await prisma.configurationSetting.create({
        data: {
          key,
          value: defaultValue,
          updatedBy: adminId,
          updatedAt: new Date(),
        },
      });
      fixtures.configurationSettingIds.add(created.id);
    }
  }
});
