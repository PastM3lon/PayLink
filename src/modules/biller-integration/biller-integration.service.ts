import { HttpStatus, Injectable } from '@nestjs/common';
import { BillerProtocol } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import { CONFIGURATION_KEYS, ConfigurationService } from '../configuration';
import type {
  BillerAdapter,
  BillerFacadeInquireInput,
  BillerFacadePayInput,
  BillerFacadeQueryStatusInput,
  BillerInquireResult,
  BillerPayResult,
  BillerQueryStatusResult,
} from './biller-adapter.interface';
import { BillerAdapterFactory } from './biller-adapter.factory';

@Injectable()
export class BillerIntegration {
  constructor(
    private readonly configuration: ConfigurationService,
    private readonly adapterFactory: BillerAdapterFactory,
  ) {}

  async inquire(
    input: BillerFacadeInquireInput,
  ): Promise<BillerInquireResult> {
    const adapter = this.getAdapter(input.protocol, input.billerName);
    const timeoutMs = await this.getTimeoutMs();
    const baseUrl = this.resolveBaseUrl(input.protocol, input.baseUrl);

    return adapter.inquire({
      billInput: input.billInput,
      baseUrl,
      timeoutMs,
    });
  }

  async pay(input: BillerFacadePayInput): Promise<BillerPayResult> {
    const adapter = this.getAdapter(input.protocol, input.billerName);
    const timeoutKey =
      input.protocol === BillerProtocol.REST_JSON_ASYNC
        ? CONFIGURATION_KEYS.biller.topUpNetTransportTimeoutSeconds
        : CONFIGURATION_KEYS.biller.timeoutSeconds;
    const timeoutMs = await this.getTimeoutMs(timeoutKey);
    const baseUrl = this.resolveBaseUrl(input.protocol, input.baseUrl);

    return adapter.pay({
      paymentReference: input.paymentReference,
      billInput: input.billInput,
      amount: input.amount,
      currency: input.currency,
      baseUrl,
      timeoutMs,
      ...(input.callbackUrl !== undefined
        ? { callbackUrl: input.callbackUrl }
        : {}),
    });
  }

  async queryStatus(
    input: BillerFacadeQueryStatusInput,
  ): Promise<BillerQueryStatusResult> {
    const adapter = this.getAdapter(input.protocol, input.billerName);
    const timeoutMs = await this.getTimeoutMs();
    const baseUrl = this.resolveBaseUrl(input.protocol, input.baseUrl);

    return adapter.queryStatus({
      paymentReference: input.paymentReference,
      baseUrl,
      timeoutMs,
    });
  }

  private getAdapter(
    protocol: BillerProtocol,
    billerName?: string,
  ): BillerAdapter {
    if (billerName?.trim()) {
      return this.adapterFactory.getAdapter(protocol, billerName);
    }
    return this.adapterFactory.getAdapter(protocol);
  }

  private async getTimeoutMs(
    key: string = CONFIGURATION_KEYS.biller.timeoutSeconds,
  ): Promise<number> {
    const timeoutSeconds = await this.configuration.getDuration(key);
    if (timeoutSeconds < 1) {
      throw new DomainError(
        'CONFIGURATION_INVALID_TIMEOUT',
        'Biller timeout must be a positive whole number of seconds',
        HttpStatus.BAD_REQUEST,
        { key },
      );
    }
    return timeoutSeconds * 1_000;
  }

  private resolveBaseUrl(
    protocol: BillerProtocol,
    explicitBaseUrl?: string,
  ): string {
    if (explicitBaseUrl !== undefined && explicitBaseUrl.trim().length > 0) {
      return explicitBaseUrl.trim();
    }

    switch (protocol) {
      case BillerProtocol.REST_JSON:
        return (
          process.env.ELECTROCO_BASE_URL?.trim() ||
          `http://127.0.0.1:${process.env.ELECTROCO_PORT?.trim() || '4001'}`
        );
      case BillerProtocol.SOAP_XML:
        return (
          process.env.AQUACO_BASE_URL?.trim() ||
          `http://127.0.0.1:${process.env.AQUACO_PORT?.trim() || '4002'}`
        );
      case BillerProtocol.REST_JSON_ASYNC:
        return (
          process.env.TOPUPNET_BASE_URL?.trim() ||
          `http://127.0.0.1:${process.env.TOPUPNET_PORT?.trim() || '4003'}`
        );
      default:
        throw new DomainError(
          'UNSUPPORTED_BILLER_PROTOCOL',
          `No default baseUrl is configured for protocol "${protocol}"`,
          HttpStatus.BAD_REQUEST,
          { protocol },
        );
    }
  }
}
