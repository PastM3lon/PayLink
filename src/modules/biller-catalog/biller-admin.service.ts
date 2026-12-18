import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AuditActorType,
  BillerProtocol,
  FeeType,
  Prisma,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { AuditLog } from '../audit';
import { ConfigurationService } from '../configuration';
import type {
  AdminBillerCatalogItemDto,
  AdminBillerServiceDto,
  CreateBillerDto,
  CreateBillerServiceDto,
  DisableCatalogItemDto,
  UpdateBillerDto,
  UpdateBillerServiceDto,
} from './biller-admin.dto';

const BILLER_PROTOCOLS = new Set<string>(Object.values(BillerProtocol));
const FEE_TYPES = new Set<string>(Object.values(FeeType));

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function truncateAuditField(value: string): string {
  return value.length <= 191 ? value : `${value.slice(0, 188)}...`;
}

function requireNonEmptyString(
  value: unknown,
  code: string,
  message: string,
  field: string,
  maxLength = 191,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(code, message, HttpStatus.BAD_REQUEST, { field });
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new DomainError(
      code,
      `${field} must not exceed ${maxLength} characters`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return trimmed;
}

function requireBoolean(
  value: unknown,
  field: string,
  defaultValue?: boolean,
): boolean {
  if (value === undefined && defaultValue !== undefined) {
    return defaultValue;
  }
  if (typeof value !== 'boolean') {
    throw new DomainError(
      'INVALID_BILLER_INPUT',
      `${field} must be a boolean`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return value;
}

function requireProtocol(value: unknown): BillerProtocol {
  if (typeof value !== 'string' || !BILLER_PROTOCOLS.has(value)) {
    throw new DomainError(
      'INVALID_BILLER_PROTOCOL',
      'protocol must be a supported BillerProtocol value',
      HttpStatus.BAD_REQUEST,
      { field: 'protocol' },
    );
  }
  return value as BillerProtocol;
}

function requireFeeType(value: unknown): FeeType {
  if (typeof value !== 'string' || !FEE_TYPES.has(value)) {
    throw new DomainError(
      'INVALID_FEE_TYPE',
      'feeType must be a supported FeeType value',
      HttpStatus.BAD_REQUEST,
      { field: 'feeType' },
    );
  }
  return value as FeeType;
}

function requireRequiredFields(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new DomainError(
      'INVALID_REQUIRED_FIELDS',
      'requiredFields must be an array of field names',
      HttpStatus.BAD_REQUEST,
      { field: 'requiredFields' },
    );
  }
  const normalized: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new DomainError(
        'INVALID_REQUIRED_FIELDS',
        'Each entry in requiredFields must be a non-empty string',
        HttpStatus.BAD_REQUEST,
        { field: 'requiredFields' },
      );
    }
    normalized.push(item.trim());
  }
  return normalized;
}

function parseMoneyString(value: unknown, field: string): Decimal {
  if (typeof value !== 'string') {
    throw new DomainError(
      'INVALID_BILLER_AMOUNT_RANGE',
      `${field} must be provided as a decimal string`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new DomainError(
      'INVALID_BILLER_AMOUNT_RANGE',
      `${field} must be a valid decimal string`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  const parsed = new Decimal(trimmed);
  if (!parsed.isFinite() || parsed.isNegative()) {
    throw new DomainError(
      'INVALID_BILLER_AMOUNT_RANGE',
      `${field} must be a finite non-negative decimal`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return parsed;
}

function normalizeReason(raw: unknown, fallback: string): string {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new DomainError(
      'INVALID_AUDIT_REASON',
      'reason must be a non-empty string when provided',
      HttpStatus.BAD_REQUEST,
      { field: 'reason' },
    );
  }
  return truncateAuditField(raw.trim());
}

function extractRequiredFields(raw: Prisma.JsonValue): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === 'string');
}

function toAdminServiceDto(service: {
  id: string;
  name: string;
  requiredFields: Prisma.JsonValue;
  minAmount: Prisma.Decimal;
  maxAmount: Prisma.Decimal;
  feeType: FeeType;
  active: boolean;
}): AdminBillerServiceDto {
  return {
    id: service.id,
    name: service.name,
    requiredFields: extractRequiredFields(service.requiredFields),
    minAmount: new Decimal(service.minAmount.toString()).toFixed(2),
    maxAmount: new Decimal(service.maxAmount.toString()).toFixed(2),
    feeType: service.feeType,
    active: service.active,
  };
}

function toAdminBillerDto(biller: {
  id: string;
  name: string;
  protocol: BillerProtocol;
  supportsLiveInquiry: boolean;
  supportsStatusQuery: boolean;
  isAsynchronous: boolean;
  active: boolean;
  services: Array<{
    id: string;
    name: string;
    requiredFields: Prisma.JsonValue;
    minAmount: Prisma.Decimal;
    maxAmount: Prisma.Decimal;
    feeType: FeeType;
    active: boolean;
  }>;
}): AdminBillerCatalogItemDto {
  return {
    id: biller.id,
    name: biller.name,
    protocol: biller.protocol,
    supportsLiveInquiry: biller.supportsLiveInquiry,
    supportsStatusQuery: biller.supportsStatusQuery,
    isAsynchronous: biller.isAsynchronous,
    active: biller.active,
    services: biller.services.map(toAdminServiceDto),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

interface ValidatedServicePayload {
  name: string;
  requiredFields: string[];
  minAmount: Decimal;
  maxAmount: Decimal;
  feeType: FeeType;
  active: boolean;
  reason: string;
}

@Injectable()
export class BillerAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configuration: ConfigurationService,
    private readonly auditLog: AuditLog,
  ) {}

  async listAllBillers(): Promise<AdminBillerCatalogItemDto[]> {
    const billers = await this.prisma.biller.findMany({
      include: {
        services: {
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    return billers.map(toAdminBillerDto);
  }

  async createBiller(
    input: CreateBillerDto,
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerCatalogItemDto> {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_INPUT',
        'A biller request body is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const name = requireNonEmptyString(
      input.name,
      'INVALID_BILLER_NAME',
      'Biller name is required',
      'name',
    );
    const protocol = requireProtocol(input.protocol);
    const supportsLiveInquiry = requireBoolean(
      input.supportsLiveInquiry,
      'supportsLiveInquiry',
    );
    const supportsStatusQuery = requireBoolean(
      input.supportsStatusQuery,
      'supportsStatusQuery',
    );
    const isAsynchronous = requireBoolean(
      input.isAsynchronous,
      'isAsynchronous',
    );
    const active = requireBoolean(input.active, 'active', true);
    const reason = normalizeReason(
      input.reason,
      'Biller created by administrator',
    );

    if (input.services !== undefined && !Array.isArray(input.services)) {
      throw new DomainError(
        'INVALID_BILLER_INPUT',
        'services must be an array when provided',
        HttpStatus.BAD_REQUEST,
        { field: 'services' },
      );
    }

    const validatedServices: ValidatedServicePayload[] = [];
    if (input.services && input.services.length > 0) {
      const allowedRange = await this.configuration.getAmountRange();
      for (const serviceInput of input.services) {
        validatedServices.push(
          this.validateCreateServiceInput(serviceInput, allowedRange, reason),
        );
      }
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const createdBiller = await tx.biller.create({
          data: {
            name,
            protocol,
            supportsLiveInquiry,
            supportsStatusQuery,
            isAsynchronous,
            active,
          },
        });

        await this.auditLog.record(
          {
            actorType: AuditActorType.ACCOUNT,
            actorId: adminId,
            action: 'BILLER_CREATED',
            reason,
            subjectType: 'biller',
            subjectId: createdBiller.id,
            ownerAccountId: null,
            oldValue: null,
            newValue: truncateAuditField(
              `name=${createdBiller.name}; protocol=${createdBiller.protocol}; active=${createdBiller.active}`,
            ),
            occurredAt: now,
          },
          tx,
        );

        const createdServices: AdminBillerServiceDto[] = [];
        for (const serviceData of validatedServices) {
          const createdService = await tx.billerService.create({
            data: {
              billerId: createdBiller.id,
              name: serviceData.name,
              requiredFields: serviceData.requiredFields as Prisma.InputJsonValue,
              minAmount: new Prisma.Decimal(serviceData.minAmount.toFixed(2)),
              maxAmount: new Prisma.Decimal(serviceData.maxAmount.toFixed(2)),
              feeType: serviceData.feeType,
              active: serviceData.active,
            },
          });

          await this.auditLog.record(
            {
              actorType: AuditActorType.ACCOUNT,
              actorId: adminId,
              action: 'BILLER_SERVICE_CREATED',
              reason: serviceData.reason,
              subjectType: 'biller_service',
              subjectId: createdService.id,
              ownerAccountId: null,
              oldValue: null,
              newValue: truncateAuditField(
                `name=${createdService.name}; min=${serviceData.minAmount.toFixed(2)}; max=${serviceData.maxAmount.toFixed(2)}; active=${createdService.active}`,
              ),
              occurredAt: now,
            },
            tx,
          );

          createdServices.push(toAdminServiceDto(createdService));
        }

        return {
          id: createdBiller.id,
          name: createdBiller.name,
          protocol: createdBiller.protocol,
          supportsLiveInquiry: createdBiller.supportsLiveInquiry,
          supportsStatusQuery: createdBiller.supportsStatusQuery,
          isAsynchronous: createdBiller.isAsynchronous,
          active: createdBiller.active,
          services: createdServices,
        };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new DomainError(
          'BILLER_ALREADY_EXISTS',
          `Biller "${name}" already exists`,
          HttpStatus.CONFLICT,
          { field: 'name' },
        );
      }
      throw error;
    }
  }

  async updateBiller(
    billerId: string,
    input: UpdateBillerDto,
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerCatalogItemDto> {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_INPUT',
        'A biller update body is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const updateData: Prisma.BillerUpdateInput = {};
    if (input.name !== undefined) {
      updateData.name = requireNonEmptyString(
        input.name,
        'INVALID_BILLER_NAME',
        'Biller name must be a non-empty string',
        'name',
      );
    }
    if (input.protocol !== undefined) {
      updateData.protocol = requireProtocol(input.protocol);
    }
    if (input.supportsLiveInquiry !== undefined) {
      updateData.supportsLiveInquiry = requireBoolean(
        input.supportsLiveInquiry,
        'supportsLiveInquiry',
      );
    }
    if (input.supportsStatusQuery !== undefined) {
      updateData.supportsStatusQuery = requireBoolean(
        input.supportsStatusQuery,
        'supportsStatusQuery',
      );
    }
    if (input.isAsynchronous !== undefined) {
      updateData.isAsynchronous = requireBoolean(
        input.isAsynchronous,
        'isAsynchronous',
      );
    }
    if (input.active !== undefined) {
      updateData.active = requireBoolean(input.active, 'active');
    }

    if (Object.keys(updateData).length === 0) {
      throw new DomainError(
        'INVALID_BILLER_UPDATE',
        'At least one biller field must be provided to update',
        HttpStatus.BAD_REQUEST,
      );
    }

    const reason = normalizeReason(
      input.reason,
      'Biller updated by administrator',
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.biller.findUnique({
          where: { id: billerId },
        });
        if (!existing) {
          throw new DomainError(
            'BILLER_NOT_FOUND',
            'Biller was not found',
            HttpStatus.NOT_FOUND,
            { billerId },
          );
        }

        const updated = await tx.biller.update({
          where: { id: billerId },
          data: updateData,
          include: {
            services: {
              orderBy: { name: 'asc' },
            },
          },
        });

        await this.auditLog.record(
          {
            actorType: AuditActorType.ACCOUNT,
            actorId: adminId,
            action: 'BILLER_UPDATED',
            reason,
            subjectType: 'biller',
            subjectId: updated.id,
            ownerAccountId: null,
            oldValue: truncateAuditField(
              `name=${existing.name}; protocol=${existing.protocol}; active=${existing.active}`,
            ),
            newValue: truncateAuditField(
              `name=${updated.name}; protocol=${updated.protocol}; active=${updated.active}`,
            ),
            occurredAt: now,
          },
          tx,
        );

        return toAdminBillerDto(updated);
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new DomainError(
          'BILLER_ALREADY_EXISTS',
          `Biller "${String(updateData.name)}" already exists`,
          HttpStatus.CONFLICT,
          { field: 'name' },
        );
      }
      throw error;
    }
  }

  async disableBiller(
    billerId: string,
    input: DisableCatalogItemDto = {},
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerCatalogItemDto> {
    if (input !== undefined && !isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_INPUT',
        'Request body must be an object',
        HttpStatus.BAD_REQUEST,
      );
    }

    const reason = normalizeReason(
      input?.reason,
      'Biller disabled by administrator',
    );

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.biller.findUnique({
        where: { id: billerId },
      });
      if (!existing) {
        throw new DomainError(
          'BILLER_NOT_FOUND',
          'Biller was not found',
          HttpStatus.NOT_FOUND,
          { billerId },
        );
      }

      const updated = await tx.biller.update({
        where: { id: billerId },
        data: { active: false },
        include: {
          services: {
            orderBy: { name: 'asc' },
          },
        },
      });

      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: adminId,
          action: 'BILLER_DISABLED',
          reason,
          subjectType: 'biller',
          subjectId: updated.id,
          ownerAccountId: null,
          oldValue: `active=${existing.active}`,
          newValue: 'active=false',
          occurredAt: now,
        },
        tx,
      );

      return toAdminBillerDto(updated);
    });
  }

  async addService(
    billerId: string,
    input: CreateBillerServiceDto,
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerServiceDto> {
    const allowedRange = await this.configuration.getAmountRange();
    const validated = this.validateCreateServiceInput(
      input,
      allowedRange,
      'Biller service created by administrator',
    );

    return this.prisma.$transaction(async (tx) => {
      const biller = await tx.biller.findUnique({
        where: { id: billerId },
        select: { id: true },
      });
      if (!biller) {
        throw new DomainError(
          'BILLER_NOT_FOUND',
          'Biller was not found',
          HttpStatus.NOT_FOUND,
          { billerId },
        );
      }

      const created = await tx.billerService.create({
        data: {
          billerId,
          name: validated.name,
          requiredFields: validated.requiredFields as Prisma.InputJsonValue,
          minAmount: new Prisma.Decimal(validated.minAmount.toFixed(2)),
          maxAmount: new Prisma.Decimal(validated.maxAmount.toFixed(2)),
          feeType: validated.feeType,
          active: validated.active,
        },
      });

      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: adminId,
          action: 'BILLER_SERVICE_CREATED',
          reason: validated.reason,
          subjectType: 'biller_service',
          subjectId: created.id,
          ownerAccountId: null,
          oldValue: null,
          newValue: truncateAuditField(
            `name=${created.name}; min=${validated.minAmount.toFixed(2)}; max=${validated.maxAmount.toFixed(2)}; active=${created.active}`,
          ),
          occurredAt: now,
        },
        tx,
      );

      return toAdminServiceDto(created);
    });
  }

  async updateService(
    billerId: string,
    serviceId: string,
    input: UpdateBillerServiceDto,
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerServiceDto> {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_SERVICE_INPUT',
        'A service update body is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const parsedName =
      input.name !== undefined
        ? requireNonEmptyString(
            input.name,
            'INVALID_SERVICE_NAME',
            'Service name must be a non-empty string',
            'name',
          )
        : undefined;
    const parsedRequiredFields =
      input.requiredFields !== undefined
        ? requireRequiredFields(input.requiredFields)
        : undefined;
    const parsedMin =
      input.minAmount !== undefined
        ? parseMoneyString(input.minAmount, 'minAmount')
        : undefined;
    const parsedMax =
      input.maxAmount !== undefined
        ? parseMoneyString(input.maxAmount, 'maxAmount')
        : undefined;
    const parsedFeeType =
      input.feeType !== undefined ? requireFeeType(input.feeType) : undefined;
    const parsedActive =
      input.active !== undefined
        ? requireBoolean(input.active, 'active')
        : undefined;

    if (
      parsedName === undefined &&
      parsedRequiredFields === undefined &&
      parsedMin === undefined &&
      parsedMax === undefined &&
      parsedFeeType === undefined &&
      parsedActive === undefined
    ) {
      throw new DomainError(
        'INVALID_BILLER_SERVICE_UPDATE',
        'At least one service field must be provided to update',
        HttpStatus.BAD_REQUEST,
      );
    }

    const reason = normalizeReason(
      input.reason,
      'Biller service updated by administrator',
    );
    const allowedRange =
      parsedMin !== undefined || parsedMax !== undefined
        ? await this.configuration.getAmountRange()
        : null;

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.billerService.findFirst({
        where: { id: serviceId, billerId },
      });
      if (!existing) {
        throw new DomainError(
          'BILLER_SERVICE_NOT_FOUND',
          'Biller service was not found',
          HttpStatus.NOT_FOUND,
          { billerId, serviceId },
        );
      }

      const nextMin = parsedMin ?? new Decimal(existing.minAmount.toString());
      const nextMax = parsedMax ?? new Decimal(existing.maxAmount.toString());

      if (allowedRange) {
        this.assertServiceAmountRange(nextMin, nextMax, allowedRange);
      }

      const updateData: Prisma.BillerServiceUpdateInput = {};
      if (parsedName !== undefined) {
        updateData.name = parsedName;
      }
      if (parsedRequiredFields !== undefined) {
        updateData.requiredFields =
          parsedRequiredFields as Prisma.InputJsonValue;
      }
      if (parsedMin !== undefined) {
        updateData.minAmount = new Prisma.Decimal(parsedMin.toFixed(2));
      }
      if (parsedMax !== undefined) {
        updateData.maxAmount = new Prisma.Decimal(parsedMax.toFixed(2));
      }
      if (parsedFeeType !== undefined) {
        updateData.feeType = parsedFeeType;
      }
      if (parsedActive !== undefined) {
        updateData.active = parsedActive;
      }

      const updated = await tx.billerService.update({
        where: { id: serviceId },
        data: updateData,
      });

      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: adminId,
          action: 'BILLER_SERVICE_UPDATED',
          reason,
          subjectType: 'biller_service',
          subjectId: updated.id,
          ownerAccountId: null,
          oldValue: truncateAuditField(
            `name=${existing.name}; min=${new Decimal(existing.minAmount.toString()).toFixed(2)}; max=${new Decimal(existing.maxAmount.toString()).toFixed(2)}; active=${existing.active}`,
          ),
          newValue: truncateAuditField(
            `name=${updated.name}; min=${nextMin.toFixed(2)}; max=${nextMax.toFixed(2)}; active=${updated.active}`,
          ),
          occurredAt: now,
        },
        tx,
      );

      return toAdminServiceDto(updated);
    });
  }

  async disableService(
    billerId: string,
    serviceId: string,
    input: DisableCatalogItemDto = {},
    adminId: string,
    now: Date = new Date(),
  ): Promise<AdminBillerServiceDto> {
    if (input !== undefined && !isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_SERVICE_INPUT',
        'Request body must be an object',
        HttpStatus.BAD_REQUEST,
      );
    }

    const reason = normalizeReason(
      input?.reason,
      'Biller service disabled by administrator',
    );

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.billerService.findFirst({
        where: { id: serviceId, billerId },
      });
      if (!existing) {
        throw new DomainError(
          'BILLER_SERVICE_NOT_FOUND',
          'Biller service was not found',
          HttpStatus.NOT_FOUND,
          { billerId, serviceId },
        );
      }

      const updated = await tx.billerService.update({
        where: { id: serviceId },
        data: { active: false },
      });

      await this.auditLog.record(
        {
          actorType: AuditActorType.ACCOUNT,
          actorId: adminId,
          action: 'BILLER_SERVICE_DISABLED',
          reason,
          subjectType: 'biller_service',
          subjectId: updated.id,
          ownerAccountId: null,
          oldValue: `active=${existing.active}`,
          newValue: 'active=false',
          occurredAt: now,
        },
        tx,
      );

      return toAdminServiceDto(updated);
    });
  }

  private validateCreateServiceInput(
    input: CreateBillerServiceDto,
    allowedRange: { min: Decimal; max: Decimal },
    defaultReason: string,
  ): ValidatedServicePayload {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_BILLER_SERVICE_INPUT',
        'A biller service object is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const name = requireNonEmptyString(
      input.name,
      'INVALID_SERVICE_NAME',
      'Service name is required',
      'name',
    );
    const requiredFields = requireRequiredFields(input.requiredFields);
    const minAmount = parseMoneyString(input.minAmount, 'minAmount');
    const maxAmount = parseMoneyString(input.maxAmount, 'maxAmount');
    this.assertServiceAmountRange(minAmount, maxAmount, allowedRange);
    const feeType = requireFeeType(input.feeType);
    const active = requireBoolean(input.active, 'active', true);
    const reason = normalizeReason(input.reason, defaultReason);

    return {
      name,
      requiredFields,
      minAmount,
      maxAmount,
      feeType,
      active,
      reason,
    };
  }

  private assertServiceAmountRange(
    minAmount: Decimal,
    maxAmount: Decimal,
    allowedRange: { min: Decimal; max: Decimal },
  ): void {
    if (minAmount.lessThan(allowedRange.min)) {
      throw new DomainError(
        'INVALID_BILLER_AMOUNT_RANGE',
        `Service minAmount cannot be below ${allowedRange.min.toFixed(2)} EGP`,
        HttpStatus.BAD_REQUEST,
        {
          field: 'minAmount',
          allowedMin: allowedRange.min.toFixed(2),
          allowedMax: allowedRange.max.toFixed(2),
        },
      );
    }
    if (maxAmount.greaterThan(allowedRange.max)) {
      throw new DomainError(
        'INVALID_BILLER_AMOUNT_RANGE',
        `Service maxAmount cannot exceed ${allowedRange.max.toFixed(2)} EGP`,
        HttpStatus.BAD_REQUEST,
        {
          field: 'maxAmount',
          allowedMin: allowedRange.min.toFixed(2),
          allowedMax: allowedRange.max.toFixed(2),
        },
      );
    }
    if (minAmount.greaterThan(maxAmount)) {
      throw new DomainError(
        'INVALID_BILLER_AMOUNT_RANGE',
        'Service minAmount cannot exceed maxAmount',
        HttpStatus.BAD_REQUEST,
        { field: 'minAmount' },
      );
    }
  }
}
