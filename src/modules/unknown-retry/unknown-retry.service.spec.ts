import { BillerCallType, BillerProtocol, PaymentState } from '@prisma/client';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigurationService } from '../configuration';
import {
  BILLER_STATUS_QUERY,
  PaymentFlowService,
} from '../payment-processing';
import { UnknownRetryService } from './unknown-retry.service';

const NOW = new Date('2026-12-18T12:00:00.000Z');
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

interface CandidateOptions {
  id: string;
  unknownMinutesAgo: number;
  attempts?: number;
  protocol?: BillerProtocol;
  supportsStatusQuery?: boolean;
  isAsynchronous?: boolean;
}

function candidate(options: CandidateOptions) {
  const unknownAt = minutesAgo(options.unknownMinutesAgo);
  const attempts = options.attempts ?? 0;
  return {
    id: options.id,
    reference: `ref-${options.id}`,
    billerServiceId: `service-${options.id}`,
    transitions: [{ occurredAt: unknownAt }],
    responseLogs: Array.from({ length: attempts }, (_, index) => ({
      attemptNumber: index + 1,
      receivedAt: unknownAt,
    })),
    billerService: {
      biller: {
        protocol: options.protocol ?? BillerProtocol.REST_JSON,
        supportsStatusQuery: options.supportsStatusQuery ?? true,
        isAsynchronous: options.isAsynchronous ?? false,
      },
    },
  };
}

describe('UnknownRetryService (US-13 AC-3 to AC-9)', () => {
  let service: UnknownRetryService;
  let prisma: {
    payment: { findMany: jest.Mock; findUnique: jest.Mock };
    billerResponseLog: { count: jest.Mock; create: jest.Mock };
  };
  let configuration: { get: jest.Mock };
  let paymentFlow: { resolveStatusQuery: jest.Mock };
  let statusQuery: { queryStatus: jest.Mock };

  beforeEach(async () => {
    prisma = {
      payment: {
        findMany: jest.fn(),
        findUnique: jest.fn().mockResolvedValue({ state: PaymentState.UNKNOWN }),
      },
      billerResponseLog: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    configuration = { get: jest.fn().mockResolvedValue('[1,5,15]') };
    paymentFlow = {
      resolveStatusQuery: jest
        .fn()
        .mockResolvedValue({ applied: true, paymentState: PaymentState.COMPLETED }),
    };
    statusQuery = {
      queryStatus: jest
        .fn()
        .mockResolvedValue({ status: 'UNKNOWN', reason: 'no answer' }),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UnknownRetryService,
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigurationService, useValue: configuration },
        { provide: PaymentFlowService, useValue: paymentFlow },
        { provide: BILLER_STATUS_QUERY, useValue: statusQuery },
      ],
    }).compile();

    service = moduleRef.get(UnknownRetryService);
  });

  it('AC-3: queries only due attempts at 1, 5 and 15 minutes, at most 3 times', async () => {
    const payments = [
      candidate({ id: 'due-1', unknownMinutesAgo: 1 }),
      candidate({ id: 'wait-5', unknownMinutesAgo: 2, attempts: 1 }),
      candidate({ id: 'due-5', unknownMinutesAgo: 5, attempts: 1 }),
      candidate({ id: 'wait-15', unknownMinutesAgo: 14, attempts: 2 }),
      candidate({ id: 'due-15', unknownMinutesAgo: 15, attempts: 2 }),
      candidate({ id: 'exhausted', unknownMinutesAgo: 60, attempts: 3 }),
    ];
    const attemptsByPayment = new Map(
      payments.map((payment) => [payment.id, payment.responseLogs.length]),
    );
    prisma.payment.findMany.mockResolvedValue(payments);
    prisma.billerResponseLog.count.mockImplementation(
      ({ where }: { where: { paymentId: string } }) =>
        Promise.resolve(attemptsByPayment.get(where.paymentId) ?? 0),
    );

    const result = await service.retryDue(NOW);

    expect(statusQuery.queryStatus.mock.calls.map(([input]) => input.paymentReference)).toEqual([
      'ref-due-1',
      'ref-due-5',
      'ref-due-15',
    ]);
    expect(prisma.billerResponseLog.create.mock.calls.map(([args]) => {
      expect(args.data.callType).toBe(BillerCallType.STATUS_QUERY);
      return args.data.attemptNumber;
    })).toEqual([1, 2, 3]);
    expect(result).toEqual({
      examined: 6,
      queried: 3,
      skipped: 3,
      resolved: 0,
    });
  });

  it('AC-4: a confirmed status query completes the payment and records resolution', async () => {
    prisma.payment.findMany.mockResolvedValue([
      candidate({ id: 'confirmed', unknownMinutesAgo: 1 }),
    ]);
    statusQuery.queryStatus.mockResolvedValue({
      status: 'COMPLETED',
      billerReference: 'bill-1',
    });

    const result = await service.retryDue(NOW);

    expect(paymentFlow.resolveStatusQuery).toHaveBeenCalledWith(
      'ref-confirmed',
      'COMPLETED',
      undefined,
      NOW,
    );
    expect(result).toMatchObject({ queried: 1, resolved: 1 });
  });

  it('AC-5: a refused status query applies the failed/refunded resolution', async () => {
    prisma.payment.findMany.mockResolvedValue([
      candidate({ id: 'refused', unknownMinutesAgo: 1 }),
    ]);
    statusQuery.queryStatus.mockResolvedValue({
      status: 'FAILED',
      reason: 'Biller refused',
    });

    await service.retryDue(NOW);

    expect(paymentFlow.resolveStatusQuery).toHaveBeenCalledWith(
      'ref-refused',
      'FAILED',
      'Biller refused',
      NOW,
    );
  });

  it('AC-6 and AC-7: three unanswered queries leave the payment Unknown and never refund', async () => {
    const payment = candidate({ id: 'unanswered', unknownMinutesAgo: 60 });
    prisma.payment.findMany.mockResolvedValue([payment]);
    prisma.billerResponseLog.count.mockImplementation(() =>
      Promise.resolve(payment.responseLogs.length),
    );
    prisma.billerResponseLog.create.mockImplementation(({ data }) => {
      payment.responseLogs.push({
        attemptNumber: data.attemptNumber,
        receivedAt: data.receivedAt,
      });
      return Promise.resolve({});
    });

    for (let round = 0; round < 3; round += 1) {
      await expect(service.retryDue(NOW)).resolves.toMatchObject({
        queried: 1,
        resolved: 0,
      });
    }
    await expect(service.retryDue(NOW)).resolves.toMatchObject({
      queried: 0,
      skipped: 1,
    });

    expect(statusQuery.queryStatus).toHaveBeenCalledTimes(3);
    expect(paymentFlow.resolveStatusQuery).not.toHaveBeenCalled();
    expect(payment.responseLogs.map((log) => log.attemptNumber)).toEqual([
      1, 2, 3,
    ]);
  });

  it('AC-8 and AC-9: billers without status queries and async billers are skipped', async () => {
    prisma.payment.findMany.mockResolvedValue([
      candidate({
        id: 'no-query',
        unknownMinutesAgo: 10,
        supportsStatusQuery: false,
      }),
      candidate({
        id: 'topupnet',
        unknownMinutesAgo: 10,
        protocol: BillerProtocol.REST_JSON_ASYNC,
        isAsynchronous: true,
      }),
    ]);

    const result = await service.retryDue(NOW);

    expect(statusQuery.queryStatus).not.toHaveBeenCalled();
    expect(prisma.billerResponseLog.create).not.toHaveBeenCalled();
    expect(result).toEqual({
      examined: 2,
      queried: 0,
      skipped: 2,
      resolved: 0,
    });
  });
});
