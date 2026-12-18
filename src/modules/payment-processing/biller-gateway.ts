import { Injectable } from '@nestjs/common';

export interface BillerGatewayRequest {
  paymentReference: string;
  billerServiceId: string;
  amount: string;
  billInput: unknown;
}

export type BillerGatewayOutcome =
  | { outcome: 'confirmed' }
  | { outcome: 'refused'; reason: string }
  | { outcome: 'accepted' }
  | { outcome: 'unclear' };

export interface BillerGateway {
  pay(request: BillerGatewayRequest): Promise<BillerGatewayOutcome>;
}

export const BILLER_GATEWAY = 'BILLER_GATEWAY';

@Injectable()
export class FakeBillerGateway implements BillerGateway {
  private readonly outcomes: BillerGatewayOutcome[] = [];

  enqueue(outcome: BillerGatewayOutcome): void {
    this.outcomes.push(outcome);
  }

  async pay(_request: BillerGatewayRequest): Promise<BillerGatewayOutcome> {
    void _request;
    return this.outcomes.shift() ?? { outcome: 'confirmed' };
  }
}
