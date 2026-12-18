export const CONFIGURATION_CACHE_TTL_MS = 30_000;

export const CONFIGURATION_KEYS = {
  dailyLimits: {
    basic: 'limits.daily.basic_egp',
    verified: 'limits.daily.verified_egp',
  },
  paymentAmount: {
    min: 'payment.amount.min_egp',
    max: 'payment.amount.max_egp',
  },
  velocity: {
    maxPayments: 'fraud.velocity.max_payments',
    windowSeconds: 'fraud.velocity.window_seconds',
    blockMinutes: 'fraud.velocity.block_minutes',
  },
  fees: {
    electricityFixed: 'fee.electricity.fixed_egp',
    waterFixed: 'fee.water.fixed_egp',
    mobileRatePercent: 'fee.mobile.rate_percent',
    mobileMinimum: 'fee.mobile.minimum_egp',
    internetThreshold: 'fee.internet.threshold_egp',
    internetUpToThreshold: 'fee.internet.up_to_threshold_egp',
    internetAboveThreshold: 'fee.internet.above_threshold_egp',
  },
  agent: {
    commissionSharePercent: 'agent.commission.share_percent',
  },
  biller: {
    timeoutSeconds: 'biller.timeout_seconds',
    topUpNetTransportTimeoutSeconds: 'biller.topupnet_transport_timeout_seconds',
  },
  payment: {
    unknownRetryDelaysMinutes: 'payment.unknown_retry_delays_minutes',
  },
  notification: {
    retryCount: 'notification.retry_count',
    retryDelaysMinutes: 'notification.retry_delays_minutes',
  },
  account: {
    verifiedUpgradeDays: 'account.verified_upgrade_days',
  },
  system: {
    timeZone: 'system.time_zone',
    feeIncomeAccountId: 'fee_income_account_id',
  },
} as const;

type FlattenValues<T> = T[keyof T] extends infer Value
  ? Value extends string
    ? Value
    : Value extends Record<string, string>
      ? Value[keyof Value]
      : never
  : never;

export type ConfigurationKey = FlattenValues<typeof CONFIGURATION_KEYS>;
