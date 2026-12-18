import { Test, type TestingModule } from '@nestjs/testing';
import {
  BillerCallType,
  BillerProtocol,
  HoldStatus,
  PaymentState,
} from '@prisma/client';
import Decimal from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service';
import { BILLER_STATUS_QUERY } from '../payment-processing';
import {
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
  resetTestDatabase,
  type FixtureScope,
} from '../../../test/paylink.fixtures';
import { UnknownRetryModule } from './unknown-retry.module';
import { UnknownRetryService } from './unknown-retry.service';

const BILL_AMOUNT = '100.00';
const NOW = new Date('2026-12-18T12:00:00.000Z');

describe('Unknown retry commands (MySQL, US-13 AC-3 to AC-9)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let retry: UnknownRetryService;
  let fakeQuery: { queryStatus: jest.Mock };
  let fixtures: FixtureScope;

  jest.setTimeout(60_000);

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [UnknownRetryModule],
    })
      .overrideProvider(BILLER_STATUS_QUERY)
      .useValue(
        (fakeQuery = { queryStatus: jest.fn() }),
      )
      .compile();
    prisma = moduleRef.get(PrismaService);
    retry = moduleRef.get(UnknownRetryService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
    fakeQuery.queryStatus.mockReset();
  });

  afterEach(async () => {
    await resetTestDatabase(prisma, fixtures);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('AC-4: a confirmed query completes the payment and charges the hold', async () => {
    const { paymentId } = await createUnknownPayment(1);
    fakeQuery.queryStatus.mockResolvedValue({
      status: 'COMPLETED',
      billerReference: 'bill-confirmed',
    });

    await expect(retry.retryDue(NOW)).resolves.toMatchObject({
      queried: 1,
      resolved: 1,
    });

    await expect(prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      .resolves.toMatchObject({ state: PaymentState.COMPLETED });
    await expect(prisma.hold.findUniqueOrThrow({ where: { paymentId } }))
      .resolves.toMatchObject({ status: HoldStatus.CHARGED });
    await expectStatusQueryLogs(paymentId, [1]);
  });

  it('AC-5: a refused query fails and refunds the payment, releasing the hold', async () => {
    const { paymentId } = await createUnknownPayment(1);
    fakeQuery.queryStatus.mockResolvedValue({
      status: 'FAILED',
      reason: 'Biller refused',
    });

    await retry.retryDue(NOW);

    await expect(prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      .resolves.toMatchObject({ state: PaymentState.REFUNDED });
    await expect(prisma.hold.findUniqueOrThrow({ where: { paymentId } }))
      .resolves.toMatchObject({ status: HoldStatus.RELEASED });
    await expectStatusQueryLogs(paymentId, [1]);
  });

  it('AC-3, AC-6 and AC-7: three unanswered queries stop at 15 minutes with no refund', async () => {
    const { paymentId } = await createUnknownPayment(60);
    fakeQuery.queryStatus.mockResolvedValue({
      status: 'UNKNOWN',
      reason: 'no answer',
    });

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(retry.retryDue(NOW)).resolves.toMatchObject({
        queried: 1,
        resolved: 0,
      });
    }
    await expect(retry.retryDue(NOW)).resolves.toMatchObject({
      queried: 0,
      skipped: 1,
    });

    expect(fakeQuery.queryStatus).toHaveBeenCalledTimes(3);
    await expect(prisma.payment.findUniqueOrThrow({ where: { id: paymentId } }))
      .resolves.toMatchObject({ state: PaymentState.UNKNOWN });
    await expect(prisma.hold.findUniqueOrThrow({ where: { paymentId } }))
      .resolves.toMatchObject({ status: HoldStatus.ACTIVE });
    await expectStatusQueryLogs(paymentId, [1, 2, 3]);
    await expect(
      prisma.paymentTransition.count({
        where: { paymentId, toState: PaymentState.REFUNDED },
      }),
    ).resolves.toBe(0);
  });

  it('AC-8 and AC-9: unsupported and asynchronous billers receive no queries', async () => {
    const unsupported = await createUnknownPayment(10);
    const asyncPayment = await createUnknownPayment(10);
    await setBillerCapabilities(unsupported.billerServiceId, {
      supportsStatusQuery: false,
    });
    await setBillerCapabilities(asyncPayment.billerServiceId, {
      protocol: BillerProtocol.REST_JSON_ASYNC,
      isAsynchronous: true,
    });

    await expect(retry.retryDue(NOW)).resolves.toMatchObject({
      queried: 0,
      skipped: 2,
    });

    expect(fakeQuery.queryStatus).not.toHaveBeenCalled();
    await expectStatusQueryLogs(unsupported.paymentId, []);
    await expectStatusQueryLogs(asyncPayment.paymentId, []);
  });

  async function createUnknownPayment(
    unknownMinutesAgo: number,
  ): Promise<{ paymentId: string; billerServiceId: string }> {
    const account = await createTestAccount(prisma, fixtures);
    await createTestLedgerEntry(prisma, fixtures, account.walletId, '1000.00');
    const paymentId = await createTestPayment(
      prisma,
      fixtures,
      account.accountId,
      BILL_AMOUNT,
    );
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { billerServiceId: true },
    });
    const occurredAt = new Date(NOW.getTime() - unknownMinutesAgo * 60_000);

    await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: paymentId },
        data: { state: PaymentState.UNKNOWN },
      });
      await tx.paymentTransition.createMany({
        data: [
          {
            paymentId,
            fromState: PaymentState.FUNDS_HELD,
            toState: PaymentState.SENT_TO_BILLER,
            event: 'markSentToBiller',
            occurredAt,
          },
          {
            paymentId,
            fromState: PaymentState.SENT_TO_BILLER,
            toState: PaymentState.UNKNOWN,
            event: 'markUnknown',
            occurredAt,
          },
        ],
      });
      await tx.hold.create({
        data: {
          walletId: account.walletId,
          paymentId,
          amount: new Decimal(BILL_AMOUNT),
          status: HoldStatus.ACTIVE,
        },
      });
    });

    return { paymentId, billerServiceId: payment.billerServiceId };
  }

  async function setBillerCapabilities(
    billerServiceId: string,
    data: {
      supportsStatusQuery?: boolean;
      protocol?: BillerProtocol;
      isAsynchronous?: boolean;
    },
  ): Promise<void> {
    const service = await prisma.billerService.findUniqueOrThrow({
      where: { id: billerServiceId },
      select: { billerId: true },
    });
    await prisma.biller.update({ where: { id: service.billerId }, data });
  }

  async function expectStatusQueryLogs(
    paymentId: string,
    attemptNumbers: number[],
  ): Promise<void> {
    const logs = await prisma.billerResponseLog.findMany({
      where: { paymentId, callType: BillerCallType.STATUS_QUERY },
      orderBy: { attemptNumber: 'asc' },
      select: { attemptNumber: true },
    });
    expect(logs.map((log) => log.attemptNumber)).toEqual(attemptNumbers);
  }
});
