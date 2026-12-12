import { INestApplication } from '@nestjs/common';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Decimal from 'decimal.js';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import {
  cleanupTestFixtures,
  createFixtureScope,
  createTestAccount,
  createTestLedgerEntry,
  createTestPayment,
} from '../../test-utils/paylink.fixtures';
import { WalletService } from './wallet.service';

interface StressRoundResult {
  round: number;
  attempts: number;
  winners: number;
  insufficientFunds: number;
  rejectedTransactions: number;
  lockWaitTimeouts: number;
  availableBalance: string;
  heldBalance: string;
  negativeBalances: number;
}

interface HoldStressReport {
  startedAt: string;
  finishedAt: string;
  database: 'MySQL';
  rounds: number;
  attemptsPerRound: number;
  initialBalance: string;
  holdAmount: string;
  results: StressRoundResult[];
  totals: {
    attempts: number;
    winners: number;
    insufficientFunds: number;
    rejectedTransactions: number;
    lockWaitTimeouts: number;
    negativeBalances: number;
  };
}

const REPORT_PATH = resolve(
  process.cwd(),
  'docs',
  'reports',
  'wallet-hold-stress-report.json',
);

function isLockWaitTimeout(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
  return (
    code === '1205' ||
    code === 'ER_LOCK_WAIT_TIMEOUT' ||
    message.includes('lock wait timeout')
  );
}

describe('Hard case #4: concurrent wallet holds (MySQL stress)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let walletService: WalletService;
  let fixtures = createFixtureScope();

  jest.setTimeout(180_000);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    walletService = app.get(WalletService);
  });

  beforeEach(() => {
    fixtures = createFixtureScope();
  });

  afterEach(async () => {
    await cleanupTestFixtures(prisma, fixtures);
  });

  afterAll(async () => {
    await app.close();
  });

  it('runs 15 rounds of 15 simultaneous 600 EGP holds without overdrafts or lock timeouts', async () => {
    const startedAt = new Date().toISOString();
    const roundResults: StressRoundResult[] = [];

    const saveReport = (): void => {
      const report: HoldStressReport = {
        startedAt,
        finishedAt: new Date().toISOString(),
        database: 'MySQL',
        rounds: 15,
        attemptsPerRound: 15,
        initialBalance: '1000.00',
        holdAmount: '600.00',
        results: roundResults,
        totals: {
          attempts: roundResults.reduce((total, round) => total + round.attempts, 0),
          winners: roundResults.reduce((total, round) => total + round.winners, 0),
          insufficientFunds: roundResults.reduce(
            (total, round) => total + round.insufficientFunds,
            0,
          ),
          rejectedTransactions: roundResults.reduce(
            (total, round) => total + round.rejectedTransactions,
            0,
          ),
          lockWaitTimeouts: roundResults.reduce(
            (total, round) => total + round.lockWaitTimeouts,
            0,
          ),
          negativeBalances: roundResults.reduce(
            (total, round) => total + round.negativeBalances,
            0,
          ),
        },
      };
      mkdirSync(dirname(REPORT_PATH), { recursive: true });
      writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    };

    for (let round = 1; round <= 15; round += 1) {
      const account = await createTestAccount(prisma, fixtures);
      await createTestLedgerEntry(
        prisma,
        fixtures,
        account.walletId,
        new Decimal('1000.00'),
      );
      const paymentIds = await Promise.all(
        Array.from({ length: 15 }, () =>
          createTestPayment(
            prisma,
            fixtures,
            account.accountId,
            new Decimal('600.00'),
          ),
        ),
      );
      const outcomes = await Promise.allSettled(
        paymentIds.map((paymentId, index) =>
          walletService.placeHold({
            accountId: account.accountId,
            paymentId,
            idempotencyKey: `hard-case-4-${round}-${index}`,
            amount: new Decimal('600.00'),
          }),
        ),
      );
      const fulfilled = outcomes
        .filter(
          (
            outcome,
          ): outcome is PromiseFulfilledResult<
            Awaited<ReturnType<WalletService['placeHold']>>
          > => outcome.status === 'fulfilled',
        )
        .map((outcome) => outcome.value);
      const balances = await walletService.getBalances(account.walletId);
      const negativeBalances = Number(
        balances.availableBalance.isNegative(),
      ) + Number(balances.heldBalance.isNegative());

      roundResults.push({
        round,
        attempts: outcomes.length,
        winners: fulfilled.filter((result) => result.ok).length,
        insufficientFunds: fulfilled.filter((result) => !result.ok).length,
        rejectedTransactions: outcomes.filter(
          (outcome) => outcome.status === 'rejected',
        ).length,
        lockWaitTimeouts: outcomes.filter(
          (outcome) =>
            outcome.status === 'rejected' &&
            isLockWaitTimeout(outcome.reason),
        ).length,
        availableBalance: balances.availableBalance.toFixed(2),
        heldBalance: balances.heldBalance.toFixed(2),
        negativeBalances,
      });
      saveReport();
    }

    const reportOutput = `Stress report saved to ${REPORT_PATH}`;
    console.info(reportOutput);
    expect(roundResults).toHaveLength(15);
    expect(roundResults.every((round) => round.winners === 1)).toBe(true);
    expect(roundResults.every((round) => round.insufficientFunds === 14)).toBe(true);
    expect(roundResults.reduce((total, round) => total + round.attempts, 0)).toBe(225);
    expect(
      roundResults.reduce((total, round) => total + round.rejectedTransactions, 0),
    ).toBe(0);
    expect(
      roundResults.reduce((total, round) => total + round.lockWaitTimeouts, 0),
    ).toBe(0);
    expect(
      roundResults.reduce((total, round) => total + round.negativeBalances, 0),
    ).toBe(0);
    expect(roundResults.every((round) => round.availableBalance === '400.00')).toBe(true);
    expect(roundResults.every((round) => round.heldBalance === '600.00')).toBe(true);
  });
});
