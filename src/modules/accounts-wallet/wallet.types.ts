import type { Money } from '../../shared/money';

export interface PlaceHoldInput {
  accountId: string;
  paymentId: string;
  idempotencyKey: string;
  amount: Money;
}

export interface HoldResult {
  holdId: string;
  accountId: string;
  paymentId: string;
  amount: Money;
  status: 'HELD';
}

export interface ReleaseHoldInput {
  holdId: string;
  paymentId: string;
  reason: string;
}

export interface CaptureHoldInput {
  holdId: string;
  paymentId: string;
}

export interface WalletBalance {
  accountId: string;
  ledgerBalance: Money;
  heldAmount: Money;
  availableBalance: Money;
}
