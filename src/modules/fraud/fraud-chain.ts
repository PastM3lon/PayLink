import { Injectable } from '@nestjs/common';
import type { Tx } from '../accounts-wallet';
import type { FraudContext, FraudResult } from './fraud.types';

@Injectable()
export class FraudChain {
  async evaluate(ctx: FraudContext, tx?: Tx): Promise<FraudResult> {
    void ctx;
    void tx;
    return { passed: true, blockAccount: false };
  }
}
