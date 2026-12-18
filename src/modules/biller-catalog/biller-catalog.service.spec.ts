import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AccountRole,
  BillerProtocol,
  FeeType,
  Prisma,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import {
  AquaCoAdapter,
  BillerAdapterFactory,
  BillerIntegration,
  ElectroCoAdapter,
  TopUpNetAdapter,
} from '../biller-integration';
import { CONFIGURATION_KEYS, ConfigurationService } from '../configuration';
import {
  ConfigurationFeeConfiguration,
  FEE_CONFIGURATION,
  FeeCalculator,
} from '../fees';
import { BillerCatalogService } from './biller-catalog.service';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createElectroCoServer } = require('../../../mock-billers/electroco');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createAquaCoServer } = require('../../../mock-billers/aquaco');

function listenServer(server: http.Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

const ELECTROCO_BILLER_ID = '00000000-0000-4000-8000-000000000101';
const AQUACO_BILLER_ID = '00000000-0000-4000-8000-000000000102';
const TOPUPNET_BILLER_ID = '00000000-0000-4000-8000-000000000103';
const NETCO_BILLER_ID = '00000000-0000-4000-8000-000000000104';

const ELECTROCO_SERVICE_ID = '00000000-0000-4000-8000-000000000201';
const AQUACO_SERVICE_ID = '00000000-0000-4000-8000-000000000202';
const TOPUPNET_SERVICE_ID = '00000000-0000-4000-8000-000000000203';
const NETCO_SERVICE_ID = '00000000-0000-4000-8000-000000000204';
const INACTIVE_SERVICE_ID = '00000000-0000-4000-8000-000000000205';

const CUSTOMER_ID = '00000000-0000-4000-8000-000000000001';
const AGENT_ID = '00000000-0000-4000-8000-000000000002';

describe('BillerCatalogService (US-07 & US-08)', () => {
  const originalElectroUrl = process.env.ELECTROCO_BASE_URL;
  const originalAquaUrl = process.env.AQUACO_BASE_URL;

  const billerServicesById = new Map([
    [
      ELECTROCO_SERVICE_ID,
      {
        id: ELECTROCO_SERVICE_ID,
        billerId: ELECTROCO_BILLER_ID,
        name: 'electricity',
        requiredFields: ['meterNumber'],
        minAmount: new Prisma.Decimal('5.00'),
        maxAmount: new Prisma.Decimal('10000.00'),
        feeType: FeeType.FIXED,
        active: true,
        biller: {
          id: ELECTROCO_BILLER_ID,
          name: 'ElectroCo',
          protocol: BillerProtocol.REST_JSON,
          active: true,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
        },
      },
    ],
    [
      AQUACO_SERVICE_ID,
      {
        id: AQUACO_SERVICE_ID,
        billerId: AQUACO_BILLER_ID,
        name: 'water',
        requiredFields: ['waterAccountNumber'],
        minAmount: new Prisma.Decimal('5.00'),
        maxAmount: new Prisma.Decimal('10000.00'),
        feeType: FeeType.FIXED,
        active: true,
        biller: {
          id: AQUACO_BILLER_ID,
          name: 'AquaCo',
          protocol: BillerProtocol.SOAP_XML,
          active: true,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
        },
      },
    ],
    [
      TOPUPNET_SERVICE_ID,
      {
        id: TOPUPNET_SERVICE_ID,
        billerId: TOPUPNET_BILLER_ID,
        name: 'mobile',
        requiredFields: ['phoneNumber'],
        minAmount: new Prisma.Decimal('5.00'),
        maxAmount: new Prisma.Decimal('10000.00'),
        feeType: FeeType.PERCENTAGE,
        active: true,
        biller: {
          id: TOPUPNET_BILLER_ID,
          name: 'TopUpNet',
          protocol: BillerProtocol.REST_JSON_ASYNC,
          active: true,
          supportsLiveInquiry: false,
          supportsStatusQuery: false,
          isAsynchronous: true,
        },
      },
    ],
    [
      NETCO_SERVICE_ID,
      {
        id: NETCO_SERVICE_ID,
        billerId: NETCO_BILLER_ID,
        name: 'internet',
        requiredFields: ['internetAccountNumber'],
        minAmount: new Prisma.Decimal('5.00'),
        maxAmount: new Prisma.Decimal('10000.00'),
        feeType: FeeType.TIERED,
        active: true,
        biller: {
          id: NETCO_BILLER_ID,
          name: 'NetCo',
          protocol: BillerProtocol.BATCH_CSV,
          active: true,
          supportsLiveInquiry: false,
          supportsStatusQuery: false,
          isAsynchronous: true,
        },
      },
    ],
    [
      INACTIVE_SERVICE_ID,
      {
        id: INACTIVE_SERVICE_ID,
        billerId: ELECTROCO_BILLER_ID,
        name: 'electricity',
        requiredFields: ['meterNumber'],
        minAmount: new Prisma.Decimal('5.00'),
        maxAmount: new Prisma.Decimal('10000.00'),
        feeType: FeeType.FIXED,
        active: false,
        biller: {
          id: ELECTROCO_BILLER_ID,
          name: 'ElectroCo',
          protocol: BillerProtocol.REST_JSON,
          active: true,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
        },
      },
    ],
  ]);

  let configValues: Record<string, string>;
  let promotions: Array<{
    id: string;
    billerId: string;
    startDate: Date;
    endDate: Date;
  }>;
  let timeoutSeconds: number;
  let createdInquiries: Array<Record<string, unknown>>;

  const prismaMock = {
    biller: {
      findMany: jest.fn(),
    },
    billerService: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        billerServicesById.get(where.id) ?? null,
      ),
    },
    inquiry: {
      create: jest.fn(
        async ({ data }: { data: Record<string, unknown> }) => {
          const saved = {
            id: `inq-${createdInquiries.length + 1}`,
            ...data,
          };
          createdInquiries.push(saved);
          return saved;
        },
      ),
    },
    account: {
      findUnique: jest.fn(),
    },
    hold: {
      create: jest.fn(),
    },
    ledgerEntry: {
      create: jest.fn(),
    },
  };

  const configurationMock = {
    get: jest.fn(async (key: string) => configValues[key]),
    getDuration: jest.fn(async (key: string) => {
      if (key === CONFIGURATION_KEYS.biller.timeoutSeconds) {
        return timeoutSeconds;
      }
      return Number(configValues[key]);
    }),
    getPromotions: jest.fn(async () => promotions),
  };

  let service: BillerCatalogService;

  beforeEach(async () => {
    jest.clearAllMocks();
    createdInquiries = [];
    timeoutSeconds = 10;
    promotions = [];
    configValues = {
      [CONFIGURATION_KEYS.fees.electricityFixed]: '2.50',
      [CONFIGURATION_KEYS.fees.waterFixed]: '2.50',
      [CONFIGURATION_KEYS.fees.mobileRatePercent]: '1.5',
      [CONFIGURATION_KEYS.fees.mobileMinimum]: '1.00',
      [CONFIGURATION_KEYS.fees.internetThreshold]: '200.00',
      [CONFIGURATION_KEYS.fees.internetUpToThreshold]: '2.00',
      [CONFIGURATION_KEYS.fees.internetAboveThreshold]: '4.00',
      [CONFIGURATION_KEYS.system.timeZone]: 'Africa/Cairo',
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BillerCatalogService,
        ElectroCoAdapter,
        AquaCoAdapter,
        TopUpNetAdapter,
        BillerAdapterFactory,
        BillerIntegration,
        FeeCalculator,
        {
          provide: FEE_CONFIGURATION,
          useClass: ConfigurationFeeConfiguration,
        },
        { provide: PrismaService, useValue: prismaMock },
        { provide: ConfigurationService, useValue: configurationMock },
      ],
    }).compile();

    service = moduleRef.get(BillerCatalogService);
  });

  afterEach(() => {
    if (originalElectroUrl === undefined) {
      delete process.env.ELECTROCO_BASE_URL;
    } else {
      process.env.ELECTROCO_BASE_URL = originalElectroUrl;
    }
    if (originalAquaUrl === undefined) {
      delete process.env.AQUACO_BASE_URL;
    } else {
      process.env.AQUACO_BASE_URL = originalAquaUrl;
    }
  });

  describe('US-07: listBillers', () => {
    it('queries only active billers and active services with Decimal string bounds', async () => {
      prismaMock.biller.findMany.mockResolvedValue([
        {
          id: ELECTROCO_BILLER_ID,
          name: 'ElectroCo',
          protocol: BillerProtocol.REST_JSON,
          active: true,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
          services: [
            {
              id: ELECTROCO_SERVICE_ID,
              name: 'electricity',
              requiredFields: ['meterNumber'],
              minAmount: new Prisma.Decimal('5.00'),
              maxAmount: new Prisma.Decimal('10000.00'),
              feeType: FeeType.FIXED,
            },
          ],
        },
        {
          id: TOPUPNET_BILLER_ID,
          name: 'TopUpNet',
          protocol: BillerProtocol.REST_JSON_ASYNC,
          active: true,
          supportsLiveInquiry: false,
          supportsStatusQuery: false,
          isAsynchronous: true,
          services: [
            {
              id: TOPUPNET_SERVICE_ID,
              name: 'mobile',
              requiredFields: ['phoneNumber'],
              minAmount: new Prisma.Decimal('5.00'),
              maxAmount: new Prisma.Decimal('10000.00'),
              feeType: FeeType.PERCENTAGE,
            },
          ],
        },
      ]);

      const result = await service.listBillers();

      expect(prismaMock.biller.findMany).toHaveBeenCalledWith({
        where: { active: true },
        include: {
          services: {
            where: { active: true },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      });
      expect(result).toEqual([
        {
          id: ELECTROCO_BILLER_ID,
          name: 'ElectroCo',
          protocol: BillerProtocol.REST_JSON,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
          services: [
            {
              id: ELECTROCO_SERVICE_ID,
              name: 'electricity',
              requiredFields: ['meterNumber'],
              minAmount: '5.00',
              maxAmount: '10000.00',
              feeType: FeeType.FIXED,
            },
          ],
        },
        {
          id: TOPUPNET_BILLER_ID,
          name: 'TopUpNet',
          protocol: BillerProtocol.REST_JSON_ASYNC,
          supportsLiveInquiry: false,
          supportsStatusQuery: false,
          isAsynchronous: true,
          services: [
            {
              id: TOPUPNET_SERVICE_ID,
              name: 'mobile',
              requiredFields: ['phoneNumber'],
              minAmount: '5.00',
              maxAmount: '10000.00',
              feeType: FeeType.PERCENTAGE,
            },
          ],
        },
      ]);
    });

    it('filters by supportsLiveInquiry when specified', async () => {
      prismaMock.biller.findMany.mockResolvedValue([]);

      await service.listBillers({ supportsLiveInquiry: true });

      expect(prismaMock.biller.findMany).toHaveBeenCalledWith({
        where: { active: true, supportsLiveInquiry: true },
        include: {
          services: {
            where: { active: true },
            orderBy: { name: 'asc' },
          },
        },
        orderBy: { name: 'asc' },
      });
    });
  });

  describe('US-08: live inquiry & local fee preview', () => {
    it('runs ElectroCo live inquiry, computes fee, persists Inquiry, and writes no hold or ledger entry', async () => {
      const { server } = createElectroCoServer({ delayMs: 0 });
      process.env.ELECTROCO_BASE_URL = await listenServer(server);

      try {
        const result = await service.runLiveInquiry(
          {
            billerServiceId: ELECTROCO_SERVICE_ID,
            billInput: { meterNumber: 'MTR-1001' },
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
          new Date('2026-12-18T10:00:00.000Z'),
        );

        expect(result).toEqual({
          inquiryId: 'inq-1',
          billerServiceId: ELECTROCO_SERVICE_ID,
          amount: '350.00',
          fee: '2.50',
          total: '352.50',
          currency: 'EGP',
          customerName: 'Demo ElectroCo Customer',
          isPromotional: false,
        });
        expect(createdInquiries).toHaveLength(1);
        expect(createdInquiries[0]).toMatchObject({
          customerId: CUSTOMER_ID,
          billerServiceId: ELECTROCO_SERVICE_ID,
          used: false,
        });
        expect(prismaMock.hold.create).not.toHaveBeenCalled();
        expect(prismaMock.ledgerEntry.create).not.toHaveBeenCalled();
      } finally {
        await closeServer(server);
      }
    });

    it('runs AquaCo live inquiry and applies promotional zero fee when promotion is active', async () => {
      const { server } = createAquaCoServer({
        minDelayMs: 0,
        maxDelayMs: 0,
        errorCode: '',
      });
      process.env.AQUACO_BASE_URL = await listenServer(server);

      try {
        const normal = await service.runLiveInquiry(
          {
            billerServiceId: AQUACO_SERVICE_ID,
            billInput: { waterAccountNumber: 'WTR-101' },
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
          new Date('2026-12-18T10:00:00.000Z'),
        );
        expect(normal).toMatchObject({
          amount: '120.00',
          fee: '2.50',
          total: '122.50',
          currency: 'EGP',
          customerName: 'Demo AquaCo Customer',
          isPromotional: false,
        });

        promotions = [
          {
            id: 'promo-1',
            billerId: AQUACO_BILLER_ID,
            startDate: new Date('2026-12-18T00:00:00.000Z'),
            endDate: new Date('2026-12-18T00:00:00.000Z'),
          },
        ];

        const promo = await service.runLiveInquiry(
          {
            billerServiceId: AQUACO_SERVICE_ID,
            billInput: { waterAccountNumber: 'WTR-101' },
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
          new Date('2026-12-18T10:00:00.000Z'),
        );
        expect(promo).toMatchObject({
          amount: '120.00',
          fee: '0.00',
          total: '120.00',
          isPromotional: true,
        });
      } finally {
        await closeServer(server);
      }
    });

    it('rejects unknown meter and biller timeouts without saving an Inquiry', async () => {
      const { server: fastServer } = createElectroCoServer({ delayMs: 0 });
      process.env.ELECTROCO_BASE_URL = await listenServer(fastServer);

      try {
        await expect(
          service.runLiveInquiry(
            {
              billerServiceId: ELECTROCO_SERVICE_ID,
              billInput: { meterNumber: 'NOT_FOUND' },
            },
            { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
          ),
        ).rejects.toMatchObject({
          code: 'METER_NOT_FOUND',
        });
      } finally {
        await closeServer(fastServer);
      }

      const { server: slowServer } = createElectroCoServer({ delayMs: 1_200 });
      process.env.ELECTROCO_BASE_URL = await listenServer(slowServer);
      timeoutSeconds = 1;

      try {
        await expect(
          service.runLiveInquiry(
            {
              billerServiceId: ELECTROCO_SERVICE_ID,
              billInput: { meterNumber: 'MTR-1001' },
            },
            { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
          ),
        ).rejects.toMatchObject({
          code: 'BILLER_TIMEOUT',
        });
      } finally {
        await closeServer(slowServer);
      }

      expect(createdInquiries).toHaveLength(0);
    });

    it('rejects live inquiry for non-live-inquiry billers (TopUpNet, NetCo) with DomainError and no HTTP call', async () => {
      await expect(
        service.runLiveInquiry(
          {
            billerServiceId: TOPUPNET_SERVICE_ID,
            billInput: { phoneNumber: '01012345678' },
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
        ),
      ).rejects.toMatchObject({
        code: 'LIVE_INQUIRY_NOT_SUPPORTED',
      });

      await expect(
        service.runLiveInquiry(
          {
            billerServiceId: NETCO_SERVICE_ID,
            billInput: { internetAccountNumber: 'NET-1' },
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
        ),
      ).rejects.toMatchObject({
        code: 'LIVE_INQUIRY_NOT_SUPPORTED',
      });

      expect(createdInquiries).toHaveLength(0);
    });

    it('calculates local fee preview for TopUpNet and NetCo (including promotions) without biller calls or DB writes', async () => {
      const topUp = await service.previewFee(
        { billerServiceId: TOPUPNET_SERVICE_ID, amount: '50.00' },
        new Date('2026-12-18T10:00:00.000Z'),
      );
      expect(topUp).toEqual({
        billerServiceId: TOPUPNET_SERVICE_ID,
        amount: '50.00',
        fee: '1.00',
        total: '51.00',
        currency: 'EGP',
        isPromotional: false,
      });

      const netCoLow = await service.previewFee(
        { billerServiceId: NETCO_SERVICE_ID, amount: '200.00' },
        new Date('2026-12-18T10:00:00.000Z'),
      );
      expect(netCoLow).toMatchObject({
        amount: '200.00',
        fee: '2.00',
        total: '202.00',
      });

      const netCoHigh = await service.previewFee(
        { billerServiceId: NETCO_SERVICE_ID, amount: '250.00' },
        new Date('2026-12-18T10:00:00.000Z'),
      );
      expect(netCoHigh).toMatchObject({
        amount: '250.00',
        fee: '4.00',
        total: '254.00',
      });

      promotions = [
        {
          id: 'promo-netco',
          billerId: NETCO_BILLER_ID,
          startDate: new Date('2026-12-18T00:00:00.000Z'),
          endDate: new Date('2026-12-18T00:00:00.000Z'),
        },
      ];
      const netCoPromo = await service.previewFee(
        { billerServiceId: NETCO_SERVICE_ID, amount: '250.00' },
        new Date('2026-12-18T10:00:00.000Z'),
      );
      expect(netCoPromo).toMatchObject({
        amount: '250.00',
        fee: '0.00',
        total: '250.00',
        isPromotional: true,
      });

      expect(createdInquiries).toHaveLength(0);
      expect(prismaMock.hold.create).not.toHaveBeenCalled();
      expect(prismaMock.ledgerEntry.create).not.toHaveBeenCalled();
    });

    it('validates preview decimal strings, inactive services, and agent customerId rules', async () => {
      await expect(
        service.previewFee({
          billerServiceId: TOPUPNET_SERVICE_ID,
          amount: 50 as unknown as string,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_PREVIEW_AMOUNT' });

      await expect(
        service.previewFee({
          billerServiceId: INACTIVE_SERVICE_ID,
          amount: '50.00',
        }),
      ).rejects.toMatchObject({ code: 'BILLER_SERVICE_INACTIVE' });

      await expect(
        service.runLiveInquiry(
          {
            billerServiceId: ELECTROCO_SERVICE_ID,
            billInput: { meterNumber: 'MTR-1' },
            customerId: '00000000-0000-4000-8000-000000000099',
          },
          { id: CUSTOMER_ID, role: AccountRole.CUSTOMER },
        ),
      ).rejects.toBeInstanceOf(DomainError);

      prismaMock.account.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.runLiveInquiry(
          {
            billerServiceId: ELECTROCO_SERVICE_ID,
            billInput: { meterNumber: 'MTR-1' },
            customerId: '00000000-0000-4000-8000-000000000099',
          },
          { id: AGENT_ID, role: AccountRole.AGENT },
        ),
      ).rejects.toMatchObject({ code: 'CUSTOMER_NOT_FOUND' });
    });
  });
});
