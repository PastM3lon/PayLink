import { Injectable } from '@nestjs/common';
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

@Injectable()
export class ElectroCoAdapter implements BillerAdapter {
  async inquire(input: BillerInquireInput): Promise<BillerInquireResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const meterNumber = requireBillInputString(input.billInput, 'meterNumber');

    const response = await fetchWithTimeout(
      `${baseUrl}/inquiry`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ meterNumber }),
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

    const body = parseJsonObject(response.text);

    if (response.status >= 200 && response.status < 300) {
      const amount = parseEgpDecimalString(body?.amount, body?.currency);
      const customerName = readStringField(body, 'customerName');
      if (!amount || !customerName) {
        return {
          ok: false,
          code: 'INVALID_BILLER_RESPONSE',
          message: 'ElectroCo inquiry response is missing valid amount or customerName',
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

    if (response.status >= 500) {
      return {
        ok: false,
        code: 'BILLER_UNAVAILABLE',
        message:
          readStringField(body, 'message') ??
          `ElectroCo inquiry failed with HTTP ${response.status}`,
      };
    }

    return {
      ok: false,
      code:
        readStringField(body, 'code') ??
        (response.status === 404 ? 'METER_NOT_FOUND' : 'INQUIRY_FAILED'),
      message:
        readStringField(body, 'message') ??
        `ElectroCo inquiry failed with HTTP ${response.status}`,
    };
  }

  async pay(input: BillerPayInput): Promise<BillerPayResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const paymentReference = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const meterNumber = requireBillInputString(input.billInput, 'meterNumber');
    const amount = assertEgpDecimalAmount(input.amount, input.currency);

    const response = await fetchWithTimeout(
      `${baseUrl}/payments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          paymentReference,
          meterNumber,
          amount: amount.toFixed(2),
          currency: 'EGP',
        }),
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        outcome: 'unclear',
        reason: response.reason,
      };
    }

    const body = parseJsonObject(response.text);

    if (response.status >= 500 || response.status === 408) {
      return {
        outcome: 'unclear',
        reason:
          readStringField(body, 'message') ??
          `ElectroCo payment returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      const status = readStringField(body, 'status');
      const billerReference = readStringField(body, 'billerReference');
      const returnedReference =
        readStringField(body, 'paymentReference') ?? paymentReference;

      if (status === 'COMPLETED' && billerReference) {
        return {
          outcome: 'confirmed',
          billerReference,
          paymentReference: returnedReference,
        };
      }
      if (status === 'FAILED') {
        return {
          outcome: 'refused',
          code: readStringField(body, 'code') ?? 'PAYMENT_REFUSED',
          message:
            readStringField(body, 'message') ?? 'Payment refused by ElectroCo',
        };
      }
      return {
        outcome: 'unclear',
        reason: 'ElectroCo payment response did not contain a confirmed status and billerReference',
      };
    }

    if (response.status >= 400 && response.status < 500) {
      const defaultCode =
        response.status === 404 ? 'METER_NOT_FOUND' : 'PAYMENT_REFUSED';
      return {
        outcome: 'refused',
        code: readStringField(body, 'code') ?? defaultCode,
        message:
          readStringField(body, 'message') ??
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
    const paymentReference = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );

    const response = await fetchWithTimeout(
      `${baseUrl}/payments/${encodeURIComponent(paymentReference)}/status`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      },
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        status: 'UNKNOWN',
        reason: response.reason,
      };
    }

    const body = parseJsonObject(response.text);

    if (response.status === 404) {
      const code = readStringField(body, 'code') ?? 'PAYMENT_NOT_FOUND';
      const message = readStringField(body, 'message');
      return {
        status: 'UNKNOWN',
        reason: message ? `${code}: ${message}` : code,
      };
    }

    if (response.status >= 500 || response.status === 408) {
      return {
        status: 'UNKNOWN',
        reason:
          readStringField(body, 'message') ??
          `ElectroCo status query returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      const status = readStringField(body, 'status');
      const billerReference = readStringField(body, 'billerReference');
      const returnedReference =
        readStringField(body, 'paymentReference') ?? paymentReference;
      const code = readStringField(body, 'code');
      const message = readStringField(body, 'message');

      if (status === 'COMPLETED' && billerReference) {
        return {
          status: 'COMPLETED',
          billerReference,
          paymentReference: returnedReference,
        };
      }
      if (status === 'FAILED') {
        return {
          status: 'FAILED',
          ...(billerReference ? { billerReference } : {}),
          paymentReference: returnedReference,
          ...(code ? { code } : {}),
          ...(message ? { message } : {}),
        };
      }
      if (status === 'PENDING') {
        return {
          status: 'PENDING',
          paymentReference: returnedReference,
        };
      }
    }

    return {
      status: 'UNKNOWN',
      reason: `Unexpected ElectroCo status response (HTTP ${response.status})`,
    };
  }
}
