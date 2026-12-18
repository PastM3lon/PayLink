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
  requireBillInputString,
  requireNonEmptyString,
} from './biller-http.util';
import {
  buildSoapEnvelope,
  extractXmlBlock,
  extractXmlTagText,
  parseSoapFault,
} from './xml.util';

const AQUACO_REFUSAL_FAULT_CODES = new Set([
  'ACCOUNT_NOT_FOUND',
  'INVALID_AMOUNT',
  'ACCOUNT_SUSPENDED',
  'PAYMENT_REFUSED',
]);

@Injectable()
export class AquaCoAdapter implements BillerAdapter {
  async inquire(input: BillerInquireInput): Promise<BillerInquireResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const waterAccountNumber = requireBillInputString(
      input.billInput,
      'waterAccountNumber',
    );

    const requestXml = buildSoapEnvelope('InquireBillRequest', {
      waterAccountNumber,
    });
    const response = await this.postSoap(
      baseUrl,
      'InquireBill',
      requestXml,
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

    const fault = parseSoapFault(response.text);
    if (fault) {
      return {
        ok: false,
        code: fault.code,
        message: fault.message,
      };
    }

    if (response.status >= 500) {
      return {
        ok: false,
        code: 'BILLER_UNAVAILABLE',
        message: `AquaCo inquiry failed with HTTP ${response.status}`,
      };
    }

    if (response.status < 200 || response.status >= 300) {
      return {
        ok: false,
        code: 'INQUIRY_FAILED',
        message: `AquaCo inquiry failed with HTTP ${response.status}`,
      };
    }

    const payload =
      extractXmlBlock(response.text, 'InquireBillResponse') ?? response.text;
    const rawAmount = extractXmlTagText(payload, 'amount');
    const currency = extractXmlTagText(payload, 'currency');
    const customerName = extractXmlTagText(payload, 'customerName');
    const amount = parseEgpDecimalString(rawAmount, currency);

    if (!amount || !customerName) {
      return {
        ok: false,
        code: 'INVALID_BILLER_RESPONSE',
        message: 'AquaCo InquireBillResponse is missing valid amount or customerName',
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

  async pay(input: BillerPayInput): Promise<BillerPayResult> {
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const paymentReference = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const waterAccountNumber = requireBillInputString(
      input.billInput,
      'waterAccountNumber',
    );
    const amount = assertEgpDecimalAmount(input.amount, input.currency);

    const requestXml = buildSoapEnvelope('PayBillRequest', {
      paymentReference,
      waterAccountNumber,
      amount: amount.toFixed(2),
      currency: 'EGP',
    });
    const response = await this.postSoap(
      baseUrl,
      'PayBill',
      requestXml,
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        outcome: 'unclear',
        reason: response.reason,
      };
    }

    const fault = parseSoapFault(response.text);
    if (fault) {
      if (AQUACO_REFUSAL_FAULT_CODES.has(fault.code)) {
        return {
          outcome: 'refused',
          code: fault.code,
          message: fault.message,
        };
      }
      if (response.status >= 500 || response.status === 408) {
        return {
          outcome: 'unclear',
          reason: `${fault.code}: ${fault.message}`,
        };
      }
      return {
        outcome: 'refused',
        code: fault.code,
        message: fault.message,
      };
    }

    if (response.status >= 500 || response.status === 408) {
      return {
        outcome: 'unclear',
        reason: `AquaCo PayBill returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      const payload =
        extractXmlBlock(response.text, 'PayBillResponse') ?? response.text;
      const status = extractXmlTagText(payload, 'status');
      const billerReference = extractXmlTagText(payload, 'billerReference');
      const returnedReference =
        extractXmlTagText(payload, 'paymentReference') ?? paymentReference;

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
          code: extractXmlTagText(payload, 'code') ?? 'PAYMENT_REFUSED',
          message:
            extractXmlTagText(payload, 'message') ?? 'Payment refused by AquaCo',
        };
      }
      return {
        outcome: 'unclear',
        reason: 'AquaCo PayBillResponse did not contain a confirmed status and billerReference',
      };
    }

    return {
      outcome: 'unclear',
      reason: `Unexpected HTTP status ${response.status} from AquaCo PayBill`,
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

    const requestXml = buildSoapEnvelope('QueryStatusRequest', {
      paymentReference,
    });
    const response = await this.postSoap(
      baseUrl,
      'QueryStatus',
      requestXml,
      input.timeoutMs,
    );

    if (response.kind !== 'response') {
      return {
        status: 'UNKNOWN',
        reason: response.reason,
      };
    }

    const fault = parseSoapFault(response.text);
    if (fault) {
      if (AQUACO_REFUSAL_FAULT_CODES.has(fault.code)) {
        return {
          status: 'FAILED',
          paymentReference,
          code: fault.code,
          message: fault.message,
        };
      }
      if (
        fault.code === 'PAYMENT_NOT_FOUND' ||
        response.status >= 500 ||
        response.status === 408
      ) {
        return {
          status: 'UNKNOWN',
          reason: `${fault.code}: ${fault.message}`,
        };
      }
      return {
        status: 'FAILED',
        paymentReference,
        code: fault.code,
        message: fault.message,
      };
    }

    if (response.status >= 500 || response.status === 408) {
      return {
        status: 'UNKNOWN',
        reason: `AquaCo QueryStatus returned HTTP ${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      const payload =
        extractXmlBlock(response.text, 'QueryStatusResponse') ?? response.text;
      const status = extractXmlTagText(payload, 'status');
      const billerReference = extractXmlTagText(payload, 'billerReference');
      const returnedReference =
        extractXmlTagText(payload, 'paymentReference') ?? paymentReference;
      const code = extractXmlTagText(payload, 'code');
      const message = extractXmlTagText(payload, 'message');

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
      reason: `Unexpected AquaCo QueryStatus response (HTTP ${response.status})`,
    };
  }

  private postSoap(
    baseUrl: string,
    soapAction: string,
    xmlBody: string,
    timeoutMs: number,
  ) {
    return fetchWithTimeout(
      `${baseUrl}/soap`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml',
          SOAPAction: soapAction,
          Accept: 'text/xml',
        },
        body: xmlBody,
      },
      timeoutMs,
    );
  }
}
