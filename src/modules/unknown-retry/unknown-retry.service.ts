import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  BillerCallType,
  BillerProtocol,
  PaymentState,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { DomainError } from '../../shared/domain-error';
import {
  BILLER_STATUS_QUERY,
  type BillerStatusQuery,
} from '../payment-processing';
import {
  CONFIGURATION_KEYS,
  ConfigurationService,
} from '../configuration';
import { PaymentFlowService } from '../payment-processing';

const DEFAULT_RETRY_DELAYS_MINUTES = [1, 5, 15];

export interface UnknownRetryResult {
  examined: number;
  queried: number;
  skipped: number;
  resolved: number;
}

interface UnknownCandidate {
  id: string;
  reference: string;
  billerServiceId: string;
  transitions: Array<{ occurredAt: Date }>;
  responseLogs: Array<{ attemptNumber: number; receivedAt: Date }>;
  billerService: {
    biller: {
      protocol: BillerProtocol;
      supportsStatusQuery: boolean;
      isAsynchronous: boolean;
    };
  };
}

/** Runs the US-13 status-query schedule for UNKNOWN payments. */
@Injectable()
export class UnknownRetryService {
  private readonly logger = new Logger(UnknownRetryService.name);
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configuration: ConfigurationService,
    private readonly paymentFlow: PaymentFlowService,
    @Inject(BILLER_STATUS_QUERY)
    private readonly statusQuery: BillerStatusQuery,
  ) {}

  async retryDue(now: Date = new Date()): Promise<UnknownRetryResult> {
    const delays = await this.getRetryDelays();
    const candidates = await this.prisma.payment.findMany({
      where: { state: PaymentState.UNKNOWN },
      select: {
        id: true,
        reference: true,
        billerServiceId: true,
        transitions: {
          where: { toState: PaymentState.UNKNOWN, event: 'markUnknown' },
          orderBy: { occurredAt: 'desc' },
          take: 1,
          select: { occurredAt: true },
        },
        responseLogs: {
          where: { callType: BillerCallType.STATUS_QUERY },
          select: { attemptNumber: true, receivedAt: true },
        },
        billerService: {
          select: {
            biller: {
              select: {
                protocol: true,
                supportsStatusQuery: true,
                isAsynchronous: true,
              },
            },
          },
        },
      },
    });

    const result: UnknownRetryResult = {
      examined: candidates.length,
      queried: 0,
      skipped: 0,
      resolved: 0,
    };

    for (const payment of candidates as UnknownCandidate[]) {
      const biller = payment.billerService.biller;
      const supportsQueries =
        biller.supportsStatusQuery &&
        !biller.isAsynchronous &&
        biller.protocol !== BillerProtocol.REST_JSON_ASYNC;
      const attempt = supportsQueries
        ? this.dueAttempt(payment, delays, now)
        : undefined;

      if (!attempt || this.inFlight.has(payment.id)) {
        result.skipped += 1;
        continue;
      }

      const current = await this.prisma.payment.findUnique({
        where: { id: payment.id },
        select: { state: true },
      });
      if (current?.state !== PaymentState.UNKNOWN) {
        result.skipped += 1;
        continue;
      }

      this.inFlight.add(payment.id);
      try {
        const outcome = await this.queryAndApply(payment, attempt, now);
        if (outcome.logged) {
          result.queried += 1;
        } else {
          result.skipped += 1;
        }
        if (outcome.resolved) {
          result.resolved += 1;
        }
      } finally {
        this.inFlight.delete(payment.id);
      }
    }

    return result;
  }

  private dueAttempt(
    payment: UnknownCandidate,
    delays: number[],
    now: Date,
  ): number | undefined {
    const unknownAt = payment.transitions[0]?.occurredAt;
    if (!unknownAt) {
      return undefined;
    }
    const attempts = payment.responseLogs.length;
    if (attempts >= delays.length) {
      return undefined;
    }
    const dueAt = new Date(
      unknownAt.getTime() + delays[attempts] * 60_000,
    );
    return now.getTime() >= dueAt.getTime() ? attempts + 1 : undefined;
  }

  private async queryAndApply(
    payment: UnknownCandidate,
    attemptNumber: number,
    now: Date,
  ): Promise<{ logged: boolean; resolved: boolean }> {
    const recordedAttempts = await this.prisma.billerResponseLog.count({
      where: {
        paymentId: payment.id,
        callType: BillerCallType.STATUS_QUERY,
      },
    });
    if (recordedAttempts !== attemptNumber - 1) {
      return { logged: false, resolved: false };
    }

    let result;
    try {
      result = await this.statusQuery.queryStatus({
        paymentReference: payment.reference,
        billerServiceId: payment.billerServiceId,
      });
    } catch (error) {
      result = {
        status: 'UNKNOWN' as const,
        reason: error instanceof Error ? error.message : 'Status query failed',
      };
    }

    await this.prisma.billerResponseLog.create({
      data: {
        paymentId: payment.id,
        callType: BillerCallType.STATUS_QUERY,
        attemptNumber,
        request: JSON.stringify({
          paymentReference: payment.reference,
          attemptNumber,
        }),
        response: JSON.stringify(result),
        receivedAt: now,
      },
    });

    if (result.status !== 'COMPLETED' && result.status !== 'FAILED') {
      return { logged: true, resolved: false };
    }

    try {
      const applied = await this.paymentFlow.resolveStatusQuery(
        payment.reference,
        result.status,
        result.reason,
        now,
      );
      return { logged: true, resolved: applied.applied };
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.code === 'PAYMENT_STATE_CONFLICT'
      ) {
        this.logger.warn(
          `Status query for ${payment.reference} lost a concurrent state transition`,
        );
        return { logged: true, resolved: false };
      }
      throw error;
    }
  }

  private async getRetryDelays(): Promise<number[]> {
    let raw: unknown;
    try {
      raw = await this.configuration.get(
        CONFIGURATION_KEYS.payment.unknownRetryDelaysMinutes,
      );
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.code === 'CONFIGURATION_NOT_FOUND'
      ) {
        return [...DEFAULT_RETRY_DELAYS_MINUTES];
      }
      throw error;
    }

    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (
      !Array.isArray(parsed) ||
      parsed.length !== 3 ||
      !parsed.every(
        (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
      )
    ) {
      throw new DomainError(
        'CONFIGURATION_INVALID_UNKNOWN_RETRY_DELAYS',
        'Unknown retry delays must be three positive minute values',
        HttpStatus.BAD_REQUEST,
        { key: CONFIGURATION_KEYS.payment.unknownRetryDelaysMinutes },
      );
    }
    return parsed as number[];
  }
}
