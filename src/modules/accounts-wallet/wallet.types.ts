import type { Money } from '../../shared/money';
import type {
  AuditActorType,
  LedgerEntry,
  LedgerEntryType,
} from '@prisma/client';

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

export interface WalletBalances {
  walletId: string;
  ledgerBalance: Money;
  availableBalance: Money;
  heldBalance: Money;
}

export type CreditLedgerEntryType =
  | LedgerEntryType.TOP_UP
  | LedgerEntryType.FEE_INCOME
  | LedgerEntryType.COMMISSION;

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
