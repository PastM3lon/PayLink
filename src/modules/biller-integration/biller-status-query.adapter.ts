import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  type BillerStatusQuery,
  type BillerStatusQueryInput,
  type BillerStatusQueryResult,
} from '../payment-processing';
import { BillerIntegration } from './biller-integration.service';

/**
 * Thin adapter: the Unknown retry worker owns the port, while biller
 * integration owns provider-specific status-query details.
 */
@Injectable()
export class BillerStatusQueryAdapter implements BillerStatusQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billerIntegration: BillerIntegration,
  ) {}

  async queryStatus(
    input: BillerStatusQueryInput,
  ): Promise<BillerStatusQueryResult> {
    const service = await this.prisma.billerService.findUniqueOrThrow({
      where: { id: input.billerServiceId },
      select: {
        biller: {
          select: {
            protocol: true,
            supportsStatusQuery: true,
          },
        },
      },
    });

    if (!service.biller.supportsStatusQuery) {
      return {
        status: 'UNKNOWN',
        reason: 'Biller does not support status queries',
      };
    }

    const result = await this.billerIntegration.queryStatus({
      protocol: service.biller.protocol,
      paymentReference: input.paymentReference,
    });

    switch (result.status) {
      case 'COMPLETED':
        return {
          status: 'COMPLETED',
          billerReference: result.billerReference,
        };
      case 'FAILED':
        return {
          status: 'FAILED',
          billerReference: result.billerReference,
          reason: result.message ?? result.code ?? 'Biller reported failure',
        };
      case 'PENDING':
        return { status: 'PENDING' };
      case 'UNKNOWN':
        return { status: 'UNKNOWN', reason: result.reason };
    }
  }
}
