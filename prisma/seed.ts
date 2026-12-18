import {
  AccountRole,
  BillerProtocol,
  FeeType,
  Prisma,
  PrismaClient,
  VerificationLevel,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { CONFIGURATION_KEYS } from '../src/modules/configuration/configuration.keys';

const prisma = new PrismaClient();

const demoAccounts = [
  {
    email: 'admin@paylink.demo',
    name: 'PayLink Demo Admin',
    role: AccountRole.ADMIN,
    verificationLevel: VerificationLevel.VERIFIED,
  },
  {
    email: 'support@paylink.demo',
    name: 'PayLink Demo Support',
    role: AccountRole.SUPPORT,
    verificationLevel: VerificationLevel.VERIFIED,
  },
  {
    email: 'customer@paylink.demo',
    name: 'PayLink Demo Customer',
    role: AccountRole.CUSTOMER,
    verificationLevel: VerificationLevel.BASIC,
  },
  {
    email: 'agent@paylink.demo',
    name: 'PayLink Demo Agent',
    role: AccountRole.AGENT,
    verificationLevel: VerificationLevel.VERIFIED,
  },
] as const;

const monetarySetting = (value: string): string =>
  new Decimal(value).toFixed(2);

const defaultConfigurationSettings = [
  { key: 'limits.daily.basic_egp', value: monetarySetting('5000') },
  { key: 'limits.daily.verified_egp', value: monetarySetting('30000') },
  { key: 'payment.amount.min_egp', value: monetarySetting('5') },
  { key: 'payment.amount.max_egp', value: monetarySetting('10000') },
  { key: 'fraud.velocity.max_payments', value: '5' },
  { key: 'fraud.velocity.window_seconds', value: '60' },
  { key: 'fraud.velocity.block_minutes', value: '10' },
  { key: 'fee.electricity.fixed_egp', value: monetarySetting('2.50') },
  { key: 'fee.water.fixed_egp', value: monetarySetting('2.50') },
  { key: 'fee.mobile.rate_percent', value: '1.5' },
  { key: 'fee.mobile.minimum_egp', value: monetarySetting('1') },
  { key: 'fee.internet.threshold_egp', value: monetarySetting('200') },
  { key: 'fee.internet.up_to_threshold_egp', value: monetarySetting('2') },
  { key: 'fee.internet.above_threshold_egp', value: monetarySetting('4') },
  { key: 'agent.commission.share_percent', value: '40' },
  { key: 'biller.timeout_seconds', value: '10' },
  { key: 'biller.topupnet_transport_timeout_seconds', value: '60' },
  { key: 'payment.unknown_retry_delays_minutes', value: '[1,5,15]' },
  { key: 'notification.retry_count', value: '3' },
  { key: 'notification.retry_delays_minutes', value: '[1,5,15]' },
  { key: 'account.verified_upgrade_days', value: '7' },
  { key: 'system.time_zone', value: 'Africa/Cairo' },
] as const;

type DemoBiller = {
  name: string;
  protocol: BillerProtocol;
  active: boolean;
  supportsLiveInquiry: boolean;
  supportsStatusQuery: boolean;
  isAsynchronous: boolean;
  services: Array<{
    name: string;
    requiredFields: Prisma.InputJsonValue;
    minAmount: string;
    maxAmount: string;
    feeType: FeeType;
    active: boolean;
  }>;
};

const demoBillers: DemoBiller[] = [
  {
    name: 'ElectroCo',
    protocol: BillerProtocol.REST_JSON,
    active: true,
    supportsLiveInquiry: true,
    supportsStatusQuery: true,
    isAsynchronous: false,
    services: [
      {
        name: 'electricity',
        requiredFields: ['meterNumber'],
        minAmount: monetarySetting('5'),
        maxAmount: monetarySetting('10000'),
        feeType: FeeType.FIXED,
        active: true,
      },
    ],
  },
  {
    name: 'AquaCo',
    protocol: BillerProtocol.SOAP_XML,
    active: true,
    supportsLiveInquiry: true,
    supportsStatusQuery: true,
    isAsynchronous: false,
    services: [
      {
        name: 'water',
        requiredFields: ['waterAccountNumber'],
        minAmount: monetarySetting('5'),
        maxAmount: monetarySetting('10000'),
        feeType: FeeType.FIXED,
        active: true,
      },
    ],
  },
  {
    name: 'TopUpNet',
    protocol: BillerProtocol.REST_JSON_ASYNC,
    active: true,
    supportsLiveInquiry: false,
    supportsStatusQuery: false,
    isAsynchronous: true,
    services: [
      {
        name: 'mobile',
        requiredFields: ['phoneNumber'],
        minAmount: monetarySetting('5'),
        maxAmount: monetarySetting('10000'),
        feeType: FeeType.PERCENTAGE,
        active: true,
      },
    ],
  },
  {
    name: 'NetCo',
    protocol: BillerProtocol.BATCH_CSV,
    active: true,
    supportsLiveInquiry: false,
    supportsStatusQuery: false,
    isAsynchronous: true,
    services: [
      {
        name: 'internet',
        requiredFields: ['internetAccountNumber'],
        minAmount: monetarySetting('5'),
        maxAmount: monetarySetting('10000'),
        feeType: FeeType.TIERED,
        active: true,
      },
    ],
  },
];

type DemoAccount = (typeof demoAccounts)[number];

async function ensureDemoAccount(
  transaction: Prisma.TransactionClient,
  definition: DemoAccount,
): Promise<string> {
  const account = await transaction.account.upsert({
    where: { email: definition.email },
    update: {
      name: definition.name,
      role: definition.role,
      verificationLevel: definition.verificationLevel,
    },
    create: {
      ...definition,
      createdAt: new Date(),
    },
  });

  await transaction.wallet.upsert({
    where: { accountId: account.id },
    update: {},
    create: {
      accountId: account.id,
      createdAt: new Date(),
    },
  });

  return account.id;
}

async function ensureDemoBiller(
  transaction: Prisma.TransactionClient,
  definition: DemoBiller,
): Promise<void> {
  const biller = await transaction.biller.upsert({
    where: { name: definition.name },
    update: {
      protocol: definition.protocol,
      active: definition.active,
      supportsLiveInquiry: definition.supportsLiveInquiry,
      supportsStatusQuery: definition.supportsStatusQuery,
      isAsynchronous: definition.isAsynchronous,
    },
    create: {
      name: definition.name,
      protocol: definition.protocol,
      active: definition.active,
      supportsLiveInquiry: definition.supportsLiveInquiry,
      supportsStatusQuery: definition.supportsStatusQuery,
      isAsynchronous: definition.isAsynchronous,
    },
  });

  for (const service of definition.services) {
    const existing = await transaction.billerService.findFirst({
      where: { billerId: biller.id, name: service.name },
    });
    const data = {
      name: service.name,
      requiredFields: service.requiredFields,
      minAmount: service.minAmount,
      maxAmount: service.maxAmount,
      feeType: service.feeType,
      active: service.active,
    };

    if (existing) {
      await transaction.billerService.update({
        where: { id: existing.id },
        data,
      });
    } else {
      await transaction.billerService.create({
        data: { ...data, billerId: biller.id },
      });
    }
  }
}

async function seedDemoData(): Promise<void> {
  await prisma.$transaction(async (transaction) => {
    const accountIds = new Map<AccountRole, string>();

    for (const definition of demoAccounts) {
      const accountId = await ensureDemoAccount(transaction, definition);
      accountIds.set(definition.role, accountId);
    }

    const adminId = accountIds.get(AccountRole.ADMIN);
    if (!adminId) {
      throw new Error('Demo admin account was not created');
    }

    for (const setting of defaultConfigurationSettings) {
      await transaction.configurationSetting.upsert({
        where: { key: setting.key },
        update: {
          value: setting.value,
          updatedBy: adminId,
        },
        create: {
          ...setting,
          updatedBy: adminId,
          updatedAt: new Date(),
        },
      });
    }

    await transaction.configurationSetting.upsert({
      where: { key: CONFIGURATION_KEYS.system.feeIncomeAccountId },
      update: {
        value: adminId,
        updatedBy: adminId,
      },
      create: {
        key: CONFIGURATION_KEYS.system.feeIncomeAccountId,
        value: adminId,
        updatedBy: adminId,
        updatedAt: new Date(),
      },
    });

    for (const definition of demoBillers) {
      await ensureDemoBiller(transaction, definition);
    }
  });
}

async function runSeed(): Promise<void> {
  try {
    await seedDemoData();
    console.info('PayLink demo accounts, configuration, and billers are seeded.');
  } finally {
    await prisma.$disconnect();
  }
}

void runSeed().catch((error: unknown) => {
  console.error('PayLink demo seed failed:', error);
  process.exitCode = 1;
});
