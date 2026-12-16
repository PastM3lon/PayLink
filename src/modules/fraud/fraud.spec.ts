import Decimal from 'decimal.js';
import type { PrismaService } from '../../prisma/prisma.service';
import type { FraudContext, FraudResult } from './fraud.types';
import type { FraudRule } from './rules/fraud-rule';
import type { Tx } from '../accounts-wallet';
import { FraudChain } from './index';

const context: FraudContext = {
  payerAccountId: 'payer-id',
  billAmount: new Decimal('12.50'),
  now: new Date('2026-01-15T12:00:00.000Z'),
};

function createTransaction(): Tx {
  return {} as unknown as Tx;
}

function createPrisma(transaction: Tx): PrismaService {
  return {
    $transaction: jest.fn(
      async (operation: (tx: Tx) => Promise<unknown>) => operation(transaction),
    ),
  } as unknown as PrismaService;
}

describe('FraudChain', () => {
  it('executes rules in order and stops after the first rejection', async () => {
    const calls: string[] = [];
    const rules: FraudRule[] = [
      {
        evaluate: jest.fn(async () => {
          calls.push('first');
          return { passed: true, blockAccount: false };
        }),
      },
      {
        evaluate: jest.fn(async () => {
          calls.push('second');
          return {
            passed: false,
            reason: 'Amount outside the allowed payment range.',
            blockAccount: false,
          };
        }),
      },
      {
        evaluate: jest.fn(async () => {
          calls.push('third');
          return { passed: true, blockAccount: false };
        }),
      },
    ];

    const result = await new FraudChain(
      createPrisma(createTransaction()),
      rules,
    ).evaluate(context, createTransaction());

    expect(calls).toEqual(['first', 'second']);
    expect(result).toEqual({
      passed: false,
      reason: 'Amount outside the allowed payment range.',
      blockAccount: false,
    });
  });

  it('passes the caller transaction to every rule', async () => {
    const tx = createTransaction();
    const first = jest.fn(async () => ({
      passed: true,
      blockAccount: false,
    }));
    const second = jest.fn(async () => ({
      passed: true,
      blockAccount: false,
    }));
    const rules: FraudRule[] = [
      { evaluate: first },
      { evaluate: second },
    ];

    await new FraudChain(createPrisma(tx), rules).evaluate(context, tx);

    expect(first).toHaveBeenCalledWith(context, tx);
    expect(second).toHaveBeenCalledWith(context, tx);
  });

  it('passes when the chain has no rules', async () => {
    const result = await new FraudChain(
      createPrisma(createTransaction()),
      [],
    ).evaluate(context, createTransaction());

    expect(result).toEqual({ passed: true, blockAccount: false });
  });

  it('opens one transaction when the caller does not provide one', async () => {
    const tx = createTransaction();
    const evaluate = jest.fn(
      async (_ctx: FraudContext, receivedTx: Tx): Promise<FraudResult> => {
        expect(receivedTx).toBe(tx);
        return { passed: true, blockAccount: false };
      },
    );
    const transaction = jest.fn(
      async (operation: (tx: Tx) => Promise<FraudResult>) => operation(tx),
    );
    const prisma = { $transaction: transaction } as unknown as PrismaService;

    await new FraudChain(prisma, [{ evaluate }]).evaluate(context);

    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
