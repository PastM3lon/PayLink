import { CONFIGURATION_KEYS } from '../modules/configuration';
import { ConfigurationFeeConfiguration } from './configuration-fee-configuration';

describe('ConfigurationFeeConfiguration', () => {
  const values: Record<string, string> = {
    [CONFIGURATION_KEYS.fees.electricityFixed]: '2.50',
    [CONFIGURATION_KEYS.fees.waterFixed]: '2.50',
    [CONFIGURATION_KEYS.fees.mobileRatePercent]: '1.5',
    [CONFIGURATION_KEYS.fees.mobileMinimum]: '1.00',
    [CONFIGURATION_KEYS.fees.internetThreshold]: '200.00',
    [CONFIGURATION_KEYS.fees.internetUpToThreshold]: '2.00',
    [CONFIGURATION_KEYS.fees.internetAboveThreshold]: '4.00',
  };
  const expectedRules = [
    [
      'electricity',
      { type: 'fixed', parameters: { amount: '2.50' } },
    ],
    [
      'water',
      { type: 'fixed', parameters: { amount: '2.50' } },
    ],
    [
      'mobile',
      {
        type: 'percentage',
        parameters: { percentage: '1.5', minimum: '1.00' },
      },
    ],
    [
      'internet',
      {
        type: 'tiered',
        parameters: {
          threshold: '200.00',
          lowFee: '2.00',
          highFee: '4.00',
        },
      },
    ],
  ] as const;

  it.each(expectedRules)('maps %s configuration to its strategy parameters', async (
    service,
    expected,
  ) => {
    const configuration = {
      get: jest.fn(async (key: string) => values[key]),
    };
    const feeConfiguration = new ConfigurationFeeConfiguration(
      configuration as never,
    );

    await expect(feeConfiguration.getFeeRule(service)).resolves.toEqual(expected);
  });

  it('returns no rule for an unsupported service', async () => {
    const configuration = { get: jest.fn() };
    const feeConfiguration = new ConfigurationFeeConfiguration(
      configuration as never,
    );

    await expect(feeConfiguration.getFeeRule('other')).resolves.toBeUndefined();
    expect(configuration.get).not.toHaveBeenCalled();
  });
});
