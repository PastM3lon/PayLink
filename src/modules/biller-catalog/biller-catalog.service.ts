import { HttpStatus, Injectable } from '@nestjs/common';
import { AccountRole, Prisma } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import { BillerIntegration } from '../biller-integration';
import { FeeCalculator } from '../fees';
import type {
  BillerCatalogItemDto,
  CreateFeePreviewDto,
  CreateInquiryDto,
  FeePreviewResponseDto,
  InquiryResponseDto,
} from './biller-catalog.dto';

export interface InquiryActor {
  id: string;
  role: AccountRole;
}

export interface ListBillersOptions {
  supportsLiveInquiry?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(
  value: unknown,
  code: string,
  message: string,
  field: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(code, message, HttpStatus.BAD_REQUEST, { field });
  }
  return value.trim();
}

function parsePositiveDecimalString(value: unknown): Decimal {
  if (typeof value !== 'string') {
    throw new DomainError(
      'INVALID_PREVIEW_AMOUNT',
      'Amount must be provided as a decimal string',
      HttpStatus.BAD_REQUEST,
      { field: 'amount' },
    );
  }
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new DomainError(
      'INVALID_PREVIEW_AMOUNT',
      'Amount must be a positive decimal string',
      HttpStatus.BAD_REQUEST,
      { field: 'amount' },
    );
  }
  const parsed = new Decimal(trimmed);
  if (!parsed.isFinite() || !parsed.isPositive()) {
    throw new DomainError(
      'INVALID_PREVIEW_AMOUNT',
      'Amount must be greater than zero',
      HttpStatus.BAD_REQUEST,
      { field: 'amount' },
    );
  }
  return parsed;
}

function extractRequiredFields(raw: Prisma.JsonValue): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((item): item is string => typeof item === 'string');
}

function mapInquiryErrorStatus(code: string): HttpStatus {
  if (code === 'BILLER_TIMEOUT') {
    return HttpStatus.GATEWAY_TIMEOUT;
  }
  if (code === 'BILLER_UNAVAILABLE') {
    return HttpStatus.BAD_GATEWAY;
  }
  if (code.endsWith('_NOT_FOUND')) {
    return HttpStatus.NOT_FOUND;
  }
  return HttpStatus.UNPROCESSABLE_ENTITY;
}

@Injectable()
export class BillerCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billerIntegration: BillerIntegration,
    private readonly feeCalculator: FeeCalculator,
  ) {}

  async listBillers(
    options: ListBillersOptions = {},
  ): Promise<BillerCatalogItemDto[]> {
    const billers = await this.prisma.biller.findMany({
      where: {
        active: true,
        ...(options.supportsLiveInquiry !== undefined
          ? { supportsLiveInquiry: options.supportsLiveInquiry }
          : {}),
      },
      include: {
        services: {
          where: { active: true },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    return billers.map((biller) => ({
      id: biller.id,
      name: biller.name,
      protocol: biller.protocol,
      supportsLiveInquiry: biller.supportsLiveInquiry,
      supportsStatusQuery: biller.supportsStatusQuery,
      isAsynchronous: biller.isAsynchronous,
      services: biller.services.map((service) => ({
        id: service.id,
        name: service.name,
        requiredFields: extractRequiredFields(service.requiredFields),
        minAmount: new Decimal(service.minAmount.toString()).toFixed(2),
        maxAmount: new Decimal(service.maxAmount.toString()).toFixed(2),
        feeType: service.feeType,
      })),
    }));
  }

  async runLiveInquiry(
    input: CreateInquiryDto,
    actor: InquiryActor,
    now: Date = new Date(),
  ): Promise<InquiryResponseDto> {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_INQUIRY_REQUEST',
        'An inquiry request body is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const billerServiceId = requireNonEmptyString(
      input.billerServiceId,
      'INVALID_BILLER_SERVICE_ID',
      'billerServiceId is required',
      'billerServiceId',
    );
    if (!isPlainObject(input.billInput)) {
      throw new DomainError(
        'INVALID_BILL_INPUT',
        'billInput must be an object',
        HttpStatus.BAD_REQUEST,
        { field: 'billInput' },
      );
    }

    const customerId = await this.resolveCustomerId(actor, input.customerId);
    const billerService = await this.loadActiveBillerService(billerServiceId);

    if (!billerService.biller.supportsLiveInquiry) {
      throw new DomainError(
        'LIVE_INQUIRY_NOT_SUPPORTED',
        `Biller "${billerService.biller.name}" does not support live inquiry`,
        HttpStatus.BAD_REQUEST,
        {
          billerId: billerService.billerId,
          billerServiceId: billerService.id,
        },
      );
    }

    const requiredFields = extractRequiredFields(billerService.requiredFields);
    for (const field of requiredFields) {
      const value = input.billInput[field];
      if (typeof value !== 'string' || value.trim().length === 0) {
        throw new DomainError(
          'INVALID_BILL_INPUT',
          `billInput.${field} is required`,
          HttpStatus.BAD_REQUEST,
          { field },
        );
      }
    }

    const inquiryResult = await this.billerIntegration.inquire({
      protocol: billerService.biller.protocol,
      billInput: input.billInput,
    });

    if (!('amount' in inquiryResult)) {
      throw new DomainError(
        inquiryResult.code,
        inquiryResult.message,
        mapInquiryErrorStatus(inquiryResult.code),
        { billerServiceId: billerService.id },
      );
    }

    const quote = await this.feeCalculator.calculate(
      billerService.billerId,
      billerService.name.trim().toLowerCase(),
      inquiryResult.amount,
      now,
    );

    const saved = await this.prisma.inquiry.create({
      data: {
        customerId,
        billerServiceId: billerService.id,
        billInput: inquiryResult.rawInput as Prisma.InputJsonValue,
        amountDue: new Prisma.Decimal(quote.billAmount.toFixed(2)),
        fee: new Prisma.Decimal(quote.fee.toFixed(2)),
        total: new Prisma.Decimal(quote.total.toFixed(2)),
        used: false,
        createdAt: now,
      },
    });

    return {
      inquiryId: saved.id,
      billerServiceId: billerService.id,
      amount: quote.billAmount.toFixed(2),
      fee: quote.fee.toFixed(2),
      total: quote.total.toFixed(2),
      currency: 'EGP',
      customerName: inquiryResult.customerName,
      isPromotional: quote.isPromotional,
    };
  }

  async previewFee(
    input: CreateFeePreviewDto,
    now: Date = new Date(),
  ): Promise<FeePreviewResponseDto> {
    if (!isPlainObject(input)) {
      throw new DomainError(
        'INVALID_PREVIEW_REQUEST',
        'A fee preview request body is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const billerServiceId = requireNonEmptyString(
      input.billerServiceId,
      'INVALID_BILLER_SERVICE_ID',
      'billerServiceId is required',
      'billerServiceId',
    );
    const amount = parsePositiveDecimalString(input.amount);
    const billerService = await this.loadActiveBillerService(billerServiceId);

    const quote = await this.feeCalculator.calculate(
      billerService.billerId,
      billerService.name.trim().toLowerCase(),
      amount,
      now,
    );

    return {
      billerServiceId: billerService.id,
      amount: quote.billAmount.toFixed(2),
      fee: quote.fee.toFixed(2),
      total: quote.total.toFixed(2),
      currency: 'EGP',
      isPromotional: quote.isPromotional,
    };
  }

  private async resolveCustomerId(
    actor: InquiryActor,
    requestedCustomerId?: string,
  ): Promise<string> {
    if (requestedCustomerId === undefined) {
      return actor.id;
    }

    const normalizedCustomerId = requireNonEmptyString(
      requestedCustomerId,
      'INVALID_CUSTOMER_ID',
      'customerId must be a non-empty string',
      'customerId',
    );

    if (actor.role === AccountRole.CUSTOMER) {
      if (normalizedCustomerId !== actor.id) {
        throw new DomainError(
          'FORBIDDEN',
          'Customers cannot run inquiries on behalf of another account',
          HttpStatus.FORBIDDEN,
        );
      }
      return actor.id;
    }

    const customer = await this.prisma.account.findUnique({
      where: { id: normalizedCustomerId },
      select: { id: true, role: true },
    });
    if (customer?.role !== AccountRole.CUSTOMER) {
      throw new DomainError(
        'CUSTOMER_NOT_FOUND',
        'The inquiry customer was not found',
        HttpStatus.NOT_FOUND,
        { customerId: normalizedCustomerId },
      );
    }

    return customer.id;
  }

  private async loadActiveBillerService(billerServiceId: string) {
    const billerService = await this.prisma.billerService.findUnique({
      where: { id: billerServiceId },
      include: { biller: true },
    });

    if (!billerService) {
      throw new DomainError(
        'BILLER_SERVICE_NOT_FOUND',
        'Biller service was not found',
        HttpStatus.NOT_FOUND,
        { billerServiceId },
      );
    }
    if (!billerService.active) {
      throw new DomainError(
        'BILLER_SERVICE_INACTIVE',
        'Biller service is inactive',
        HttpStatus.CONFLICT,
        { billerServiceId },
      );
    }
    if (!billerService.biller.active) {
      throw new DomainError(
        'BILLER_INACTIVE',
        'Biller is inactive',
        HttpStatus.CONFLICT,
        { billerId: billerService.billerId },
      );
    }

    return billerService;
  }
}
