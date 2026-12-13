import Decimal from 'decimal.js';
import { FraudChain } from './index';

describe('FraudChain shared pass-through contract', () => {
  it('approves the context with the pass-through result', async () => {
    const fraudChain = new FraudChain();

    await expect(
      fraudChain.evaluate(
        {
          payerAccountId: 'payer-id',
          billAmount: new Decimal('12.50'),
          now: new Date('2026-01-15T12:00:00.000Z'),
        },
      ),
    ).resolves.toEqual({ passed: true, blockAccount: false });
  });
});
