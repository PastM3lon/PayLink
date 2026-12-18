import { HttpStatus, Injectable } from '@nestjs/common';
import { BillerProtocol } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import { AquaCoAdapter } from './aquaco.adapter';
import type { BillerAdapter } from './biller-adapter.interface';
import { ElectroCoAdapter } from './electroco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';

@Injectable()
export class BillerAdapterFactory {
  private readonly adaptersByProtocol: Partial<
    Record<BillerProtocol, BillerAdapter>
  >;

  constructor(
    electroCoAdapter: ElectroCoAdapter,
    aquaCoAdapter: AquaCoAdapter,
    topUpNetAdapter: TopUpNetAdapter,
  ) {
    this.adaptersByProtocol = {
      [BillerProtocol.REST_JSON]: electroCoAdapter,
      [BillerProtocol.SOAP_XML]: aquaCoAdapter,
      [BillerProtocol.REST_JSON_ASYNC]: topUpNetAdapter,
    };
  }

  getAdapter(protocol: BillerProtocol): BillerAdapter {
    const adapter = this.adaptersByProtocol[protocol];
    if (!adapter) {
      throw new DomainError(
        'UNSUPPORTED_BILLER_PROTOCOL',
        `No live biller adapter is registered for protocol "${protocol}"`,
        HttpStatus.BAD_REQUEST,
        { protocol },
      );
    }
    return adapter;
  }
}
