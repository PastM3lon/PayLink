import { HttpStatus } from '@nestjs/common';
import {
  AuditActorType,
  BillerProtocol,
  FeeType,
  Prisma,
} from '@prisma/client';
import { Test } from '@nestjs/testing';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import { ConfigurationService } from '../configuration';
import { BillerAdminService } from './biller-admin.service';

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const BILLER_ID = '00000000-0000-4000-8000-000000000101';
const SERVICE_ID = '00000000-0000-4000-8000-000000000201';

describe('BillerAdminService (US-06)', () => {
  let tx: {
    biller: {
      create: jest.Mock;
      findUnique: jest.Mock;
      update: jest.Mock;
    };
    billerService: {
      create: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
    };
  };

  let prismaMock: {
    biller: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  let configurationMock: {
    getAmountRange: jest.Mock;
  };

  let auditLogMock: {
    record: jest.Mock;
  };

  let service: BillerAdminService;

  beforeEach(async () => {
    tx = {
      biller: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      billerService: {
        create: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
    };

    prismaMock = {
      biller: {
        findMany: jest.fn(),
      },
      $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };

    configurationMock = {
      getAmountRange: jest.fn().mockResolvedValue({
        min: new Decimal('5.00'),
        max: new Decimal('10000.00'),
      }),
    };

    auditLogMock = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        BillerAdminService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: ConfigurationService, useValue: configurationMock },
        { provide: AuditLog, useValue: auditLogMock },
      ],
    }).compile();

    service = moduleRef.get(BillerAdminService);
  });

  it('lists all billers and services including disabled ones', async () => {
    prismaMock.biller.findMany.mockResolvedValue([
      {
        id: BILLER_ID,
        name: 'ElectroCo',
        protocol: BillerProtocol.REST_JSON,
        supportsLiveInquiry: true,
        supportsStatusQuery: true,
        isAsynchronous: false,
        active: false,
        services: [
          {
            id: SERVICE_ID,
            name: 'electricity',
            requiredFields: ['meterNumber'],
            minAmount: new Prisma.Decimal('5.00'),
            maxAmount: new Prisma.Decimal('10000.00'),
            feeType: FeeType.FIXED,
            active: false,
          },
        ],
      },
    ]);

    const result = await service.listAllBillers();

    expect(prismaMock.biller.findMany).toHaveBeenCalledWith({
      include: { services: { orderBy: { name: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    expect(result).toEqual([
      {
        id: BILLER_ID,
        name: 'ElectroCo',
        protocol: BillerProtocol.REST_JSON,
        supportsLiveInquiry: true,
        supportsStatusQuery: true,
        isAsynchronous: false,
        active: false,
        services: [
          {
            id: SERVICE_ID,
            name: 'electricity',
            requiredFields: ['meterNumber'],
            minAmount: '5.00',
            maxAmount: '10000.00',
            feeType: FeeType.FIXED,
            active: false,
          },
        ],
      },
    ]);
  });

  it('creates a biller with initial services and writes audit records in the transaction', async () => {
    const now = new Date('2026-12-18T12:00:00.000Z');
    tx.biller.create.mockResolvedValue({
      id: BILLER_ID,
      name: 'GasCo',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: true,
    });
    tx.billerService.create.mockResolvedValue({
      id: SERVICE_ID,
      billerId: BILLER_ID,
      name: 'gas',
      requiredFields: ['gasMeterNumber'],
      minAmount: new Prisma.Decimal('5.00'),
      maxAmount: new Prisma.Decimal('10000.00'),
      feeType: FeeType.FIXED,
      active: true,
    });

    const created = await service.createBiller(
      {
        name: 'GasCo',
        protocol: BillerProtocol.REST_JSON,
        supportsLiveInquiry: true,
        supportsStatusQuery: true,
        isAsynchronous: false,
        reason: 'Onboard GasCo',
        services: [
          {
            name: 'gas',
            requiredFields: ['gasMeterNumber'],
            minAmount: '5.00',
            maxAmount: '10000.00',
            feeType: FeeType.FIXED,
          },
        ],
      },
      ADMIN_ID,
      now,
    );

    expect(created).toEqual({
      id: BILLER_ID,
      name: 'GasCo',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: true,
      services: [
        {
          id: SERVICE_ID,
          name: 'gas',
          requiredFields: ['gasMeterNumber'],
          minAmount: '5.00',
          maxAmount: '10000.00',
          feeType: FeeType.FIXED,
          active: true,
        },
      ],
    });

    expect(auditLogMock.record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        actorType: AuditActorType.ACCOUNT,
        actorId: ADMIN_ID,
        action: 'BILLER_CREATED',
        reason: 'Onboard GasCo',
        subjectType: 'biller',
        subjectId: BILLER_ID,
        ownerAccountId: null,
        occurredAt: now,
      }),
      tx,
    );
    expect(auditLogMock.record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        actorType: AuditActorType.ACCOUNT,
        actorId: ADMIN_ID,
        action: 'BILLER_SERVICE_CREATED',
        reason: 'Onboard GasCo',
        subjectType: 'biller_service',
        subjectId: SERVICE_ID,
        ownerAccountId: null,
        occurredAt: now,
      }),
      tx,
    );
  });

  it('rejects duplicate biller names with 409 CONFLICT', async () => {
    tx.biller.create.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.createBiller(
        {
          name: 'ElectroCo',
          protocol: BillerProtocol.REST_JSON,
          supportsLiveInquiry: true,
          supportsStatusQuery: true,
          isAsynchronous: false,
        },
        ADMIN_ID,
      ),
    ).rejects.toMatchObject({
      code: 'BILLER_ALREADY_EXISTS',
      statusCode: HttpStatus.CONFLICT,
    });
  });

  it('edits an existing biller and records BILLER_UPDATED audit log', async () => {
    const now = new Date('2026-12-18T12:05:00.000Z');
    tx.biller.findUnique.mockResolvedValue({
      id: BILLER_ID,
      name: 'ElectroCo',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: true,
    });
    tx.biller.update.mockResolvedValue({
      id: BILLER_ID,
      name: 'ElectroCo v2',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: true,
      services: [],
    });

    const updated = await service.updateBiller(
      BILLER_ID,
      { name: 'ElectroCo v2', reason: 'API v2 upgrade' },
      ADMIN_ID,
      now,
    );

    expect(updated.name).toBe('ElectroCo v2');
    expect(auditLogMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BILLER_UPDATED',
        subjectType: 'biller',
        subjectId: BILLER_ID,
        reason: 'API v2 upgrade',
        occurredAt: now,
      }),
      tx,
    );
  });

  it('soft-disables a biller without cascading to child services and records BILLER_DISABLED', async () => {
    const now = new Date('2026-12-18T12:10:00.000Z');
    tx.biller.findUnique.mockResolvedValue({
      id: BILLER_ID,
      name: 'ElectroCo',
      active: true,
    });
    tx.biller.update.mockResolvedValue({
      id: BILLER_ID,
      name: 'ElectroCo',
      protocol: BillerProtocol.REST_JSON,
      supportsLiveInquiry: true,
      supportsStatusQuery: true,
      isAsynchronous: false,
      active: false,
      services: [
        {
          id: SERVICE_ID,
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: new Prisma.Decimal('5.00'),
          maxAmount: new Prisma.Decimal('10000.00'),
          feeType: FeeType.FIXED,
          active: true,
        },
      ],
    });

    const disabled = await service.disableBiller(
      BILLER_ID,
      { reason: 'Maintenance' },
      ADMIN_ID,
      now,
    );

    expect(disabled.active).toBe(false);
    expect(disabled.services[0].active).toBe(true);
    expect(tx.billerService.update).not.toHaveBeenCalled();
    expect(auditLogMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BILLER_DISABLED',
        subjectType: 'biller',
        subjectId: BILLER_ID,
        reason: 'Maintenance',
        oldValue: 'active=true',
        newValue: 'active=false',
        occurredAt: now,
      }),
      tx,
    );
  });

  it('enforces configured payment range (5.00..10000.00) and allows minAmount == maxAmount', async () => {
    tx.biller.findUnique.mockResolvedValue({ id: BILLER_ID });

    // Below 5.00
    await expect(
      service.addService(
        BILLER_ID,
        {
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: '4.99',
          maxAmount: '100.00',
          feeType: FeeType.FIXED,
        },
        ADMIN_ID,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BILLER_AMOUNT_RANGE' });

    // Above 10000.00
    await expect(
      service.addService(
        BILLER_ID,
        {
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: '5.00',
          maxAmount: '10000.01',
          feeType: FeeType.FIXED,
        },
        ADMIN_ID,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BILLER_AMOUNT_RANGE' });

    // minAmount > maxAmount
    await expect(
      service.addService(
        BILLER_ID,
        {
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: '500.00',
          maxAmount: '400.00',
          feeType: FeeType.FIXED,
        },
        ADMIN_ID,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BILLER_AMOUNT_RANGE' });

    // JS number rejected
    await expect(
      service.addService(
        BILLER_ID,
        {
          name: 'electricity',
          requiredFields: ['meterNumber'],
          minAmount: 5 as unknown as string,
          maxAmount: '100.00',
          feeType: FeeType.FIXED,
        },
        ADMIN_ID,
      ),
    ).rejects.toBeInstanceOf(DomainError);

    expect(tx.billerService.create).not.toHaveBeenCalled();
    expect(auditLogMock.record).not.toHaveBeenCalled();

    // minAmount == maxAmount == 100.00 is accepted
    tx.billerService.create.mockResolvedValueOnce({
      id: SERVICE_ID,
      billerId: BILLER_ID,
      name: 'electricity',
      requiredFields: ['meterNumber'],
      minAmount: new Prisma.Decimal('100.00'),
      maxAmount: new Prisma.Decimal('100.00'),
      feeType: FeeType.FIXED,
      active: true,
    });

    const equalBounds = await service.addService(
      BILLER_ID,
      {
        name: 'electricity',
        requiredFields: ['meterNumber'],
        minAmount: '100.00',
        maxAmount: '100.00',
        feeType: FeeType.FIXED,
      },
      ADMIN_ID,
    );
    expect(equalBounds.minAmount).toBe('100.00');
    expect(equalBounds.maxAmount).toBe('100.00');
  });

  it('edits and disables a service with range validation against existing sibling bound and writes audit logs', async () => {
    const now = new Date('2026-12-18T12:15:00.000Z');
    tx.billerService.findFirst.mockResolvedValue({
      id: SERVICE_ID,
      billerId: BILLER_ID,
      name: 'electricity',
      requiredFields: ['meterNumber'],
      minAmount: new Prisma.Decimal('50.00'),
      maxAmount: new Prisma.Decimal('500.00'),
      feeType: FeeType.FIXED,
      active: true,
    });

    // Updating only minAmount above existing maxAmount (500.00) must fail
    await expect(
      service.updateService(
        BILLER_ID,
        SERVICE_ID,
        { minAmount: '600.00' },
        ADMIN_ID,
        now,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_BILLER_AMOUNT_RANGE' });
    expect(tx.billerService.update).not.toHaveBeenCalled();

    // Valid edit of requiredFields and bounds
    tx.billerService.update.mockResolvedValueOnce({
      id: SERVICE_ID,
      billerId: BILLER_ID,
      name: 'electricity',
      requiredFields: ['meterNumber', 'regionCode'],
      minAmount: new Prisma.Decimal('5.00'),
      maxAmount: new Prisma.Decimal('10000.00'),
      feeType: FeeType.FIXED,
      active: true,
    });

    const edited = await service.updateService(
      BILLER_ID,
      SERVICE_ID,
      {
        requiredFields: ['meterNumber', 'regionCode'],
        minAmount: '5.00',
        maxAmount: '10000.00',
        reason: 'Expand electricity range',
      },
      ADMIN_ID,
      now,
    );
    expect(edited.requiredFields).toEqual(['meterNumber', 'regionCode']);
    expect(auditLogMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BILLER_SERVICE_UPDATED',
        subjectType: 'biller_service',
        subjectId: SERVICE_ID,
        reason: 'Expand electricity range',
      }),
      tx,
    );

    // Disable service
    tx.billerService.update.mockResolvedValueOnce({
      id: SERVICE_ID,
      billerId: BILLER_ID,
      name: 'electricity',
      requiredFields: ['meterNumber', 'regionCode'],
      minAmount: new Prisma.Decimal('5.00'),
      maxAmount: new Prisma.Decimal('10000.00'),
      feeType: FeeType.FIXED,
      active: false,
    });

    const disabled = await service.disableService(
      BILLER_ID,
      SERVICE_ID,
      { reason: 'Retire service' },
      ADMIN_ID,
      now,
    );
    expect(disabled.active).toBe(false);
    expect(auditLogMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BILLER_SERVICE_DISABLED',
        subjectType: 'biller_service',
        subjectId: SERVICE_ID,
        reason: 'Retire service',
        oldValue: 'active=true',
        newValue: 'active=false',
      }),
      tx,
    );
  });
});
