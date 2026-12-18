import { HttpStatus } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DomainError } from '../../shared/domain-error';
import type { BillInput } from './biller-adapter.interface';

export type HttpFetchResult =
  | {
      kind: 'response';
      status: number;
      text: string;
    }
  | {
      kind: 'timeout' | 'network';
      reason: string;
    };

export function normalizeBaseUrl(baseUrl: string): string {
  if (typeof baseUrl !== 'string' || baseUrl.trim().length === 0) {
    throw new DomainError(
      'INVALID_BILLER_BASE_URL',
      'Biller baseUrl must be a non-empty URL string',
      HttpStatus.BAD_REQUEST,
    );
  }
  return baseUrl.trim().replace(/\/+$/, '');
}

export function requireBillInputString(
  billInput: BillInput,
  field: string,
): string {
  if (!billInput || typeof billInput !== 'object') {
    throw new DomainError(
      'INVALID_BILL_INPUT',
      `billInput.${field} is required`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  const value = billInput[field];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(
      'INVALID_BILL_INPUT',
      `billInput.${field} must be a non-empty string`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return value.trim();
}

export function requireNonEmptyString(
  value: string,
  field: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new DomainError(
      'INVALID_BILLER_REQUEST',
      `${field} must be a non-empty string`,
      HttpStatus.BAD_REQUEST,
      { field },
    );
  }
  return value.trim();
}

export function assertEgpDecimalAmount(
  amount: Decimal,
  currency: string,
): Decimal {
  if (!Decimal.isDecimal(amount) || !amount.isFinite() || !amount.isPositive()) {
    throw new DomainError(
      'INVALID_PAYMENT_AMOUNT',
      'amount must be a positive Decimal instance',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (currency !== 'EGP') {
    throw new DomainError(
      'UNSUPPORTED_CURRENCY',
      `Unsupported currency "${currency}"; expected "EGP"`,
      HttpStatus.BAD_REQUEST,
      { currency },
    );
  }
  return amount;
}

export function parseEgpDecimalString(
  rawAmount: unknown,
  rawCurrency: unknown,
): Decimal | null {
  if (rawCurrency !== 'EGP' || typeof rawAmount !== 'string') {
    return null;
  }
  const trimmed = rawAmount.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return null;
  }
  const parsed = new Decimal(trimmed);
  if (!parsed.isFinite() || parsed.isNegative()) {
    return null;
  }
  return parsed;
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  if (text.trim().length === 0) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function readStringField(
  obj: Record<string, unknown> | null,
  field: string,
): string | undefined {
  if (!obj) {
    return undefined;
  }
  const value = obj[field];
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<HttpFetchResult> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new DomainError(
      'INVALID_BILLER_TIMEOUT',
      'timeoutMs must be a positive number',
      HttpStatus.BAD_REQUEST,
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const text = await response.text();
    return {
      kind: 'response',
      status: response.status,
      text,
    };
  } catch (error: unknown) {
    if (
      controller.signal.aborted ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      return {
        kind: 'timeout',
        reason: `Biller request timed out after ${timeoutMs}ms`,
      };
    }
    const message =
      error instanceof Error ? error.message : 'Unknown network error';
    return {
      kind: 'network',
      reason: `Network error calling biller: ${message}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
