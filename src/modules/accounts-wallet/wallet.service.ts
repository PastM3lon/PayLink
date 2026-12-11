import { Injectable } from '@nestjs/common';
import {
  CaptureHoldInput,
  HoldResult,
  PlaceHoldInput,
  ReleaseHoldInput,
  WalletBalance,
} from './wallet.types';

@Injectable()
export class WalletService {
  /**
   * Places a hold on available funds inside a database transaction.
   */
  placeHold(_input: PlaceHoldInput): Promise<HoldResult> {
    void _input;
    throw new Error('Not implemented: WalletService.placeHold');
  }

  /**
   * Releases funds reserved by a hold.
   */
  releaseHold(_input: ReleaseHoldInput): Promise<void> {
    void _input;
    throw new Error('Not implemented: WalletService.releaseHold');
  }

  /**
   * Captures a hold as a completed wallet debit.
   */
  captureHold(_input: CaptureHoldInput): Promise<void> {
    void _input;
    throw new Error('Not implemented: WalletService.captureHold');
  }

  /**
   * Returns the ledger-derived balance and currently held funds.
   */
  getBalance(_accountId: string): Promise<WalletBalance> {
    void _accountId;
    throw new Error('Not implemented: WalletService.getBalance');
  }
}
