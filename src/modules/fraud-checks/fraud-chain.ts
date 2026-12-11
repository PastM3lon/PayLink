import { Injectable } from '@nestjs/common';
import {
  FraudAssessmentInput,
  FraudAssessmentResult,
} from './fraud.types';

@Injectable()
export class FraudChain {
  /**
   * Evaluates a payment against the configured fraud checks.
   */
  assess(_input: FraudAssessmentInput): Promise<FraudAssessmentResult> {
    void _input;
    throw new Error('Not implemented: FraudChain.assess');
  }
}
