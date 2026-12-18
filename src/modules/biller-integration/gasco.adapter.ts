import { HttpStatus, Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { DomainError } from '../../shared/domain-error';
import type {
  BillerAdapter,
  BillerInquireInput,
  BillerInquireResult,
  BillerPayInput,
  BillerPayResult,
  BillerQueryStatusInput,
  BillerQueryStatusResult,
} from './biller-adapter.interface';
import {
  assertEgpDecimalAmount,
  fetchWithTimeout,
  normalizeBaseUrl,
  parseEgpDecimalString,
  parseJsonObject,
  readStringField,
  requireBillInputString,
  requireNonEmptyString,
} from './biller-http.util';

function amountToMinorUnits(amount: Decimal): number {
  const minor = amount.times(100);
  if (!minor.isInteger()) {
    throw new DomainError(
      'INVALID_GASCO_AMOUNT',
      'GasCo amount must resolve to whole minor units',
      HttpStatus.BAD_REQUEST,
      { amount: amount.toFixed(2) },
    );
  }
  const numeric = minor.toNumber();
  if (!Number.isSafeInteger(numeric)) {
    throw new DomainError(
      'INVALID_GASCO_AMOUNT',
      'GasCo amount is outside the safe integer minor-unit range',
      HttpStatus.BAD_REQUEST,
      { amount: amount.toFixed(2) },
    );
  }
  return numeric;
}

@Injectable()
export class GasCoAdapter implements BillerAdapter {
  readonly billerName = 'GasCo';

  async inquire(input: BillerInquireInput): Promise<BillerInquireResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const accountRef = requireBillInputString(input.billInput, 'accountRef');
    const requestBody = JSON.stringify({ accountRef });

    const response = await fetchWithTimeout(
      `${baseUrl}/quote`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        ok: false,
        code:
          response.kind === 'timeout'
            ? 'BILLER_TIMEOUT'
            : 'BILLER_UNAVAILABLE',
        message: response.reason,
      };
    }

    const payload = parseJsonObject(response.text);

    if (response.status >= 200 && response.status < 300) {
      const amount = parseEgpDecimalString(
        payload?.amountDue,
        payload?.currencyCode ?? 'EGP',
      );
      const customerName = readStringField(payload, 'accountName');
      if (!amount || !customerName) {
        return {
          ok: false,
          code: 'INVALID_BILLER_RESPONSE',
          message:
            'GasCo quote response is missing a valid amountDue or accountName',
        };
      }
      return {
        ok: true,
        amount,
        currency: 'EGP',
        customerName,
        rawInput: input.billInput,
      };
    }

    return {
      ok: false,
      code:
        readStringField(payload, 'errorCode') ??
        (response.status === 404 ? 'ACCOUNT_NOT_FOUND' : 'INQUIRY_FAILED'),
      message:
        readStringField(payload, 'errorMessage') ??
        `GasCo inquiry failed with HTTP ${response.status}`,
    };
  }

  async pay(input: BillerPayInput): Promise<BillerPayResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const transactionRef = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const accountRef = requireBillInputString(input.billInput, 'accountRef');
    const amount = assertEgpDecimalAmount(input.amount, input.currency);
    const requestBody = JSON.stringify({
      transactionRef,
      accountRef,
      amountMinor: amountToMinorUnits(amount),
    });

    const response = await fetchWithTimeout(
      `${baseUrl}/charge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return { outcome: 'unclear', reason: response.reason };
    }

    const payload = parseJsonObject(response.text);
    const providerRef = readStringField(payload, 'providerRef');
    const returnedRef =
      readStringField(payload, 'transactionRef') ?? transactionRef;
    const errorCode = readStringField(payload, 'errorCode');
    const errorMessage = readStringField(payload, 'errorMessage');

    if (response.status >= 500 || response.status === 408) {
      return {
        outcome: 'unclear',
        reason:
          errorMessage ?? `GasCo payment returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      if (!providerRef) {
        return {
          outcome: 'unclear',
          reason: 'GasCo payment response is missing providerRef',
        };
      }
      return {
        outcome: 'confirmed',
        billerReference: providerRef,
        paymentReference: returnedRef,
      };
    }

    return {
      outcome: 'refused',
      code: errorCode ?? 'PAYMENT_REFUSED',
      message: errorMessage ?? `GasCo refused the payment`,
    };
  }

  async queryStatus(
    input: BillerQueryStatusInput,
  ): Promise<BillerQueryStatusResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const transactionRef = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );

    const response = await fetchWithTimeout(
      `${baseUrl}/charges/${encodeURIComponent(transactionRef)}`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return { status: 'UNKNOWN', reason: response.reason };
    }

    const payload = parseJsonObject(response.text);
    const status = readStringField(payload, 'status');
    const providerRef = readStringField(payload, 'providerRef');
    const errorCode = readStringField(payload, 'errorCode');
    const errorMessage = readStringField(payload, 'errorMessage');

    if (response.status >= 200 && response.status < 300) {
      if (status === 'COMPLETED' && providerRef) {
        return {
          status: 'COMPLETED',
          billerReference: providerRef,
          paymentReference: transactionRef,
        };
      }
      if (status === 'FAILED') {
        return {
          status: 'FAILED',
          billerReference: providerRef,
          paymentReference: transactionRef,
          code: errorCode,
          message: errorMessage,
        };
      }
      if (status === 'PENDING') {
        return { status: 'PENDING', paymentReference: transactionRef };
      }
      return {
        status: 'UNKNOWN',
        reason: `Unexpected GasCo status "${status ?? ''}"`,
      };
    }

    return {
      status: 'UNKNOWN',
      reason:
        errorCode ??
        errorMessage ??
        `GasCo status query failed with HTTP ${response.status}`,
    };
  }
}
