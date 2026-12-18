import { Injectable } from '@nestjs/common';
import { BillerProtocol } from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import type {
  BillerGateway,
  BillerGatewayOutcome,
  BillerGatewayRequest,
} from '../payment-processing/biller-gateway';
import { BillerIntegration } from './biller-integration.service';
import type { BillInput } from './biller-adapter.interface';

@Injectable()
export class BillerGatewayAdapter implements BillerGateway {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billerIntegration: BillerIntegration,
  ) {}

  async pay(request: BillerGatewayRequest): Promise<BillerGatewayOutcome> {
    const billerService = await this.prisma.billerService.findUniqueOrThrow({
      where: { id: request.billerServiceId },
      select: { biller: { select: { protocol: true } } },
    });
    const protocol = billerService.biller.protocol;
    const result = await this.billerIntegration.pay({
      protocol,
      paymentReference: request.paymentReference,
      billInput: this.asBillInput(request.billInput),
      amount: new Decimal(request.amount),
      currency: 'EGP',
      ...(protocol === BillerProtocol.REST_JSON_ASYNC
        ? { callbackUrl: process.env.TOPUPNET_CALLBACK_URL?.trim() }
        : {}),
    });

    switch (result.outcome) {
      case 'confirmed':
        return { outcome: 'confirmed' };
      case 'accepted':
        return { outcome: 'accepted' };
      case 'refused':
        return { outcome: 'refused', reason: result.message };
      case 'unclear':
        return { outcome: 'unclear' };
    }
  }

  private asBillInput(value: unknown): BillInput {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new TypeError('Biller payment input must be an object');
    }
    return Object.fromEntries(Object.entries(value));
  }
}
