import type { Money } from '../../shared/money';
import type {
  AuditActorType,
  Hold,
  LedgerEntry,
  LedgerEntryType,
  TopUpMethod,
} from '@prisma/client';

export interface PlaceHoldInput {
  accountId: string;
  paymentId: string;
  idempotencyKey: string;
  amount: Money;
}

export interface HoldResult {
  ok: true;
  holdId: string;
  accountId: string;
  paymentId: string;
  amount: Money;
  status: 'HELD';
}

export interface InsufficientFundsHoldResult {
  ok: false;
  code: 'INSUFFICIENT_FUNDS';
  availableBalance: Money;
  requestedAmount: Money;
}

export type PlaceHoldResult = HoldResult | InsufficientFundsHoldResult;

export interface ConfirmHoldOptions {
  fee: Money;
  commission?: Money;
}

export interface ConfirmHoldResult {
  confirmed: boolean;
}

export interface ReleaseHoldResult {
  released: boolean;
}

export interface CaptureHoldInput {
  holdId: string;
  paymentId: string;
}

export type PaymentHold = Hold;

export interface WalletBalance {
  accountId: string;
  ledgerBalance: Money;
  heldAmount: Money;
  availableBalance: Money;
}

export interface WalletBalances {
  walletId: string;
  ledgerBalance: Money;
  availableBalance: Money;
  heldBalance: Money;
}

export type CreditLedgerEntryType = Extract<
  LedgerEntryType,
  'TOP_UP' | 'FEE_INCOME' | 'COMMISSION'
>;

export interface LedgerActor {
  actorType: AuditActorType;
  actorId: string | null;
}

export interface AppendLedgerEntryInput {
  walletId: string;
  type: LedgerEntryType;
  amount: Money;
  reason: string;
  paymentId?: string;
  topUpId?: string;
  agentId?: string;
  createdAt?: Date;
}

export interface WalletTransactionsPage {
  entries: Pick<
    LedgerEntry,
    'id' | 'type' | 'amount' | 'reason' | 'createdAt' | 'paymentId' | 'topUpId'
  >[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface TopUpInput {
  actorAccountId: string;
  targetAccountId?: string;
  amount: Money;
  method: TopUpMethod;
  idempotencyKey: string;
}

export interface TopUpResult {
  topUpId: string;
  ledgerEntryId: string;
  walletId: string;
  amount: Money;
  method: TopUpMethod;
  agentId: string | null;
  createdAt: Date;
}
