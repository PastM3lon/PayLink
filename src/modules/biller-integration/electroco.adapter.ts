import { HttpStatus, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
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
  parseJsonObject,
  readStringField,
  requireBillInputString,
  requireNonEmptyString,
} from './biller-http.util';

const CURRENCY_CODE = 'EGP';

/**
 * Local test/dev fallback only. Deployed environments should set
 * ELECTROCO_V2_SIGNING_SECRET; the mock server uses the same fallback.
 */
const FALLBACK_SIGNING_SECRET = 'electroco-v2-local-dev-secret';

function signingSecret(): string {
  return (
    process.env.ELECTROCO_V2_SIGNING_SECRET?.trim() || FALLBACK_SIGNING_SECRET
  );
}

function signedHeaders(
  method: 'GET' | 'POST',
  path: string,
  body: string,
): Record<string, string> {
  const timestamp = Date.now().toString();
  const signature = createHmac('sha256', signingSecret())
    .update(`${timestamp}.${method}.${path}.${body}`)
    .digest('hex');

  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-ElectroCo-Timestamp': timestamp,
    'X-ElectroCo-Signature': signature,
  };
}

function parsePiasters(raw: unknown): Decimal | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 0 ? new Decimal(raw) : null;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    return new Decimal(raw.trim());
  }
  return null;
}

function amountToPiasters(amount: Decimal): number {
  const piasters = amount.times(100);
  if (!piasters.isInteger()) {
    throw new DomainError(
      'INVALID_ELECTROCO_AMOUNT',
      'ElectroCo v2 amount must resolve to whole piasters',
      HttpStatus.BAD_REQUEST,
      { amount: amount.toFixed(2) },
    );
  }
  const numeric = piasters.toNumber();
  if (!Number.isSafeInteger(numeric)) {
    throw new DomainError(
      'INVALID_ELECTROCO_AMOUNT',
      'ElectroCo v2 amount is outside the safe integer piasters range',
      HttpStatus.BAD_REQUEST,
      { amount: amount.toFixed(2) },
    );
  }
  return numeric;
}

@Injectable()
export class ElectroCoAdapter implements BillerAdapter {
  async inquire(input: BillerInquireInput): Promise<BillerInquireResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const meterId = requireBillInputString(input.billInput, 'meterNumber');
    const path = '/inquiry';
    const requestBody = JSON.stringify({ meterId });

    const response = await fetchWithTimeout(
      `${baseUrl}${path}`,
      {
        method: 'POST',
        headers: signedHeaders('POST', path, requestBody),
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
      const piasters = parsePiasters(payload?.amountPiasters);
      const currencyCode = readStringField(payload, 'currencyCode');
      const subscriberName = readStringField(payload, 'subscriberName');
      if (!piasters || currencyCode !== CURRENCY_CODE || !subscriberName) {
        return {
          ok: false,
          code: 'INVALID_BILLER_RESPONSE',
          message:
            'ElectroCo v2 inquiry response is missing valid amountPiasters, currencyCode or subscriberName',
        };
      }
      return {
        ok: true,
        amount: piasters.div(100),
        currency: 'EGP',
        customerName: subscriberName,
        rawInput: input.billInput,
      };
    }

    if (response.status >= 500) {
      return {
        ok: false,
        code: 'BILLER_UNAVAILABLE',
        message:
          readStringField(payload, 'errorMessage') ??
          `ElectroCo inquiry failed with HTTP ${response.status}`,
      };
    }

    return {
      ok: false,
      code:
        readStringField(payload, 'errorCode') ??
        (response.status === 404 ? 'METER_NOT_FOUND' : 'INQUIRY_FAILED'),
      message:
        readStringField(payload, 'errorMessage') ??
        `ElectroCo inquiry failed with HTTP ${response.status}`,
    };
  }

  async pay(input: BillerPayInput): Promise<BillerPayResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const txRef = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const meterId = requireBillInputString(input.billInput, 'meterNumber');
    const amount = assertEgpDecimalAmount(input.amount, input.currency);
    const path = '/payments';
    const requestBody = JSON.stringify({
      txRef,
      meterId,
      amountPiasters: amountToPiasters(amount),
      currencyCode: CURRENCY_CODE,
    });

    const response = await fetchWithTimeout(
      `${baseUrl}${path}`,
      {
        method: 'POST',
        headers: signedHeaders('POST', path, requestBody),
        body: requestBody,
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        outcome: 'unclear',
        reason: response.reason,
      };
    }

    const payload = parseJsonObject(response.text);
    const state = readStringField(payload, 'state');
    const providerRef = readStringField(payload, 'providerRef');
    const returnedRef = readStringField(payload, 'txRef') ?? txRef;
    const errorCode = readStringField(payload, 'errorCode');
    const errorMessage = readStringField(payload, 'errorMessage');

    if (response.status >= 500 || response.status === 408) {
      return {
        outcome: 'unclear',
        reason:
          errorMessage ??
          `ElectroCo payment returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      if (state === 'COMPLETED' && providerRef) {
        return {
          outcome: 'confirmed',
          billerReference: providerRef,
          paymentReference: returnedRef,
        };
      }
      if (state === 'FAILED') {
        return {
          outcome: 'refused',
          code: errorCode ?? 'PAYMENT_REFUSED',
          message: errorMessage ?? 'Payment refused by ElectroCo',
        };
      }
      return {
        outcome: 'unclear',
        reason:
          'ElectroCo v2 payment response did not contain a completed state and providerRef',
      };
    }

    if (response.status >= 400 && response.status < 500) {
      const defaultCode =
        response.status === 404 ? 'METER_NOT_FOUND' : 'PAYMENT_REFUSED';
      return {
        outcome: 'refused',
        code: errorCode ?? defaultCode,
        message:
          errorMessage ??
          `ElectroCo payment refused with HTTP ${response.status}`,
      };
    }

    return {
      outcome: 'unclear',
      reason: `Unexpected HTTP status ${response.status} from ElectroCo`,
    };
  }

  async queryStatus(
    input: BillerQueryStatusInput,
  ): Promise<BillerQueryStatusResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const txRef = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const path = `/payments/${encodeURIComponent(txRef)}/status`;
    const requestBody = '';

    const response = await fetchWithTimeout(
      `${baseUrl}${path}`,
      {
        method: 'GET',
        headers: signedHeaders('GET', path, requestBody),
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        status: 'UNKNOWN',
        reason: response.reason,
      };
    }

    const payload = parseJsonObject(response.text);
    const state = readStringField(payload, 'state');
    const providerRef = readStringField(payload, 'providerRef');
    const returnedRef = readStringField(payload, 'txRef') ?? txRef;
    const errorCode = readStringField(payload, 'errorCode');
    const errorMessage = readStringField(payload, 'errorMessage');

    if (response.status === 404) {
      const code = errorCode ?? 'PAYMENT_NOT_FOUND';
      return {
        status: 'UNKNOWN',
        reason: errorMessage ? `${code}: ${errorMessage}` : code,
      };
    }

    if (response.status >= 500 || response.status === 408) {
      return {
        status: 'UNKNOWN',
        reason:
          errorMessage ??
          `ElectroCo status query returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      if (state === 'COMPLETED' && providerRef) {
        return {
          status: 'COMPLETED',
          billerReference: providerRef,
          paymentReference: returnedRef,
        };
      }
      if (state === 'FAILED') {
        return {
          status: 'FAILED',
          ...(providerRef ? { billerReference: providerRef } : {}),
          paymentReference: returnedRef,
          ...(errorCode ? { code: errorCode } : {}),
          ...(errorMessage ? { message: errorMessage } : {}),
        };
      }
      if (state === 'PENDING') {
        return {
          status: 'PENDING',
          paymentReference: returnedRef,
        };
      }
    }

    return {
      status: 'UNKNOWN',
      reason: `Unexpected ElectroCo v2 status response (HTTP ${response.status})`,
    };
  }
}
