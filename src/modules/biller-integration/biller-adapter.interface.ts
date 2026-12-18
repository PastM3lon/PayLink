import type Decimal from 'decimal.js';
import type { BillerProtocol } from '@prisma/client';

export type BillInput = Record<string, unknown>;

export interface BillerInquireInput {
  billInput: BillInput;
  baseUrl: string;
  timeoutMs: number;
}

export type BillerInquireResult =
  | {
      ok: true;
      amount: Decimal;
      currency: 'EGP';
      customerName: string;
      rawInput: BillInput;
    }
  | {
      ok: false;
      code: string;
      message: string;
    };

export interface BillerPayInput {
  paymentReference: string;
  billInput: BillInput;
  amount: Decimal;
  currency: 'EGP';
  baseUrl: string;
  timeoutMs: number;
  callbackUrl?: string;
}

export type BillerPayResult =
  | {
      outcome: 'confirmed' | 'accepted';
      billerReference: string;
      paymentReference: string;
    }
  | {
      outcome: 'refused';
      code: string;
      message: string;
    }
  | {
      outcome: 'unclear';
      reason: string;
    };

export interface BillerQueryStatusInput {
  paymentReference: string;
  baseUrl: string;
  timeoutMs: number;
}

export type BillerQueryStatusResult =
  | {
      status: 'COMPLETED';
      billerReference: string;
      paymentReference: string;
      code?: string;
      message?: string;
    }
  | {
      status: 'FAILED';
      billerReference?: string;
      paymentReference: string;
      code?: string;
      message?: string;
    }
  | {
      status: 'PENDING';
      paymentReference: string;
    }
  | {
      status: 'UNKNOWN';
      reason: string;
    };

export interface BillerAdapter {
  inquire(input: BillerInquireInput): Promise<BillerInquireResult>;
  pay(input: BillerPayInput): Promise<BillerPayResult>;
  queryStatus(input: BillerQueryStatusInput): Promise<BillerQueryStatusResult>;
}

export interface BillerFacadeInquireInput {
  protocol: BillerProtocol;
  billerName?: string;
  billInput: BillInput;
  baseUrl?: string;
}

export interface BillerFacadePayInput {
  protocol: BillerProtocol;
  billerName?: string;
  paymentReference: string;
  billInput: BillInput;
  amount: Decimal;
  currency: 'EGP';
  baseUrl?: string;
  callbackUrl?: string;
}

export interface BillerFacadeQueryStatusInput {
  protocol: BillerProtocol;
  billerName?: string;
  paymentReference: string;
  baseUrl?: string;
}
