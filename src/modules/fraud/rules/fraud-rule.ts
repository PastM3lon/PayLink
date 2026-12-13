import type { Tx } from '../../accounts-wallet';
import type { FraudContext, FraudResult } from '../fraud.types';

export interface FraudRule {
  evaluate(context: FraudContext, tx: Tx): Promise<FraudResult>;
}
