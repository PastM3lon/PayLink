import type { Account } from '@prisma/client';

export const ACCOUNT_UPGRADE_SERVICE = Symbol('ACCOUNT_UPGRADE_SERVICE');

export interface AccountUpgradeService {
  upgradeIfEligible(account: Account, now: Date): Promise<Account>;
}
