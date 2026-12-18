import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { BillerProtocol } from '@prisma/client';
import { DomainError } from '../../shared/domain-error';
import { AquaCoAdapter } from './aquaco.adapter';
import type { BillerAdapter } from './biller-adapter.interface';
import { ElectroCoAdapter } from './electroco.adapter';
import { GasCoAdapter } from './gasco.adapter';
import { TopUpNetAdapter } from './topupnet.adapter';

@Injectable()
export class BillerAdapterFactory {
  private readonly adaptersByProtocol: Partial<
    Record<BillerProtocol, BillerAdapter>
  >;
  private readonly adaptersByBillerName = new Map<string, BillerAdapter>();

  constructor(
    electroCoAdapter: ElectroCoAdapter,
    aquaCoAdapter: AquaCoAdapter,
    topUpNetAdapter: TopUpNetAdapter,
    @Optional() gasCoAdapter?: GasCoAdapter,
  ) {
    this.adaptersByProtocol = {
      [BillerProtocol.REST_JSON]: electroCoAdapter,
      [BillerProtocol.SOAP_XML]: aquaCoAdapter,
      [BillerProtocol.REST_JSON_ASYNC]: topUpNetAdapter,
    };
    if (gasCoAdapter) {
      this.adaptersByBillerName.set(gasCoAdapter.billerName, gasCoAdapter);
    }
  }

  getAdapter(protocol: BillerProtocol, billerName?: string): BillerAdapter {
    if (billerName?.trim()) {
      const namedAdapter = this.adaptersByBillerName.get(billerName.trim());
      if (namedAdapter) {
        return namedAdapter;
      }
      throw new DomainError(
        'UNSUPPORTED_BILLER_ADAPTER',
        `No biller adapter is registered for biller "${billerName}"`,
        HttpStatus.BAD_REQUEST,
        { billerName },
      );
    }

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
