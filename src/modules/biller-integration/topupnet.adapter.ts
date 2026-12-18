import { HttpStatus, Injectable } from '@nestjs/common';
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

@Injectable()
export class TopUpNetAdapter implements BillerAdapter {
  async inquire(_input: BillerInquireInput): Promise<BillerInquireResult> {
    void _input;
    throw new DomainError(
      'OPERATION_NOT_SUPPORTED',
      'TopUpNet does not support live inquiry',
      HttpStatus.BAD_REQUEST,
    );
  }

  async pay(input: BillerPayInput): Promise<BillerPayResult> {
    const callbackUrl = this.resolveCallbackUrl(input.callbackUrl);
    const baseUrl = normalizeBaseUrl(input.baseUrl);
    const paymentReference = requireNonEmptyString(
      input.paymentReference,
      'paymentReference',
    );
    const phoneNumber = requireBillInputString(input.billInput, 'phoneNumber');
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
          phoneNumber,
          amount: amount.toFixed(2),
          currency: 'EGP',
          callbackUrl,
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
          `TopUpNet payment returned HTTP ${response.status}`,
      };
    }

    if (response.status === 202 || (response.status >= 200 && response.status < 300)) {
      const status = readStringField(body, 'status');
      const billerReference = readStringField(body, 'billerReference');
      const returnedReference =
        readStringField(body, 'paymentReference') ?? paymentReference;

      if (status === 'ACCEPTED' && billerReference) {
        return {
          outcome: 'accepted',
          billerReference,
          paymentReference: returnedReference,
        };
      }
      if (status === 'FAILED') {
        return {
          outcome: 'refused',
          code: readStringField(body, 'code') ?? 'PAYMENT_REFUSED',
          message:
            readStringField(body, 'message') ?? 'Payment refused by TopUpNet',
        };
      }
      return {
        outcome: 'unclear',
        reason: 'TopUpNet payment response did not contain an ACCEPTED status and billerReference',
      };
    }

    if (response.status === 400 || response.status === 422 || response.status === 404) {
      return {
        outcome: 'refused',
        code: readStringField(body, 'code') ?? 'INVALID_PHONE',
        message:
          readStringField(body, 'message') ??
          `TopUpNet payment refused with HTTP ${response.status}`,
      };
    }

    if (response.status > 400 && response.status < 500) {
      return {
        outcome: 'refused',
        code: readStringField(body, 'code') ?? 'PAYMENT_REFUSED',
        message:
          readStringField(body, 'message') ??
          `TopUpNet payment refused with HTTP ${response.status}`,
      };
    }

    return {
      outcome: 'unclear',
      reason: `Unexpected HTTP status ${response.status} from TopUpNet`,
    };
  }

  async queryStatus(
    _input: BillerQueryStatusInput,
  ): Promise<BillerQueryStatusResult> {
    void _input;
    throw new DomainError(
      'OPERATION_NOT_SUPPORTED',
      'TopUpNet does not support status queries',
      HttpStatus.BAD_REQUEST,
    );
  }

  private resolveCallbackUrl(explicitCallbackUrl?: string): string {
    const candidate =
      explicitCallbackUrl?.trim() || process.env.TOPUPNET_CALLBACK_URL?.trim();
    if (!candidate) {
      throw new DomainError(
        'CONFIGURATION_NOT_FOUND',
        'TopUpNet callbackUrl is not configured (provide input.callbackUrl or set TOPUPNET_CALLBACK_URL)',
        HttpStatus.INTERNAL_SERVER_ERROR,
        { envVar: 'TOPUPNET_CALLBACK_URL' },
      );
    }
    return candidate;
  }
}
