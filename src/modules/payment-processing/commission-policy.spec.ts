import Decimal from 'decimal.js';
import { CommissionPolicy } from './commission-policy';

describe('CommissionPolicy', () => {
  it('calculates the configured percentage using half-up rounding to two decimals', async () => {
    const configuration = {
      get: jest.fn().mockResolvedValue('12.5'),
    };
    const policy = new CommissionPolicy(configuration as never);

    await expect(policy.calculate(new Decimal('1.00'))).resolves.toEqual(
      new Decimal('0.13'),
    );
    expect(configuration.get).toHaveBeenCalledWith(
      'agent.commission.share_percent',
    );
  });
});
