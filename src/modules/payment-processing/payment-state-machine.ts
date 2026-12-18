import { PaymentState } from '@prisma/client';

export type PaymentAction =
  | 'holdFunds'
  | 'reject'
  | 'markSentToBiller'
  | 'complete'
  | 'fail'
  | 'markUnknown'
  | 'refund';

export interface AllowedPaymentAction {
  ok: true;
  fromState: PaymentState;
  toState: PaymentState;
  event: PaymentAction;
  reason: string | null;
  occurredAt: Date;
}

export interface RefusedPaymentAction {
  ok: false;
}

export type PaymentActionResult =
  | AllowedPaymentAction
  | RefusedPaymentAction;

interface PaymentStateContext {
  readonly state: PaymentState;
  transition(
    fromState: PaymentState,
    toState: PaymentState,
    action: PaymentAction,
    occurredAt: Date,
    reason: string | null,
  ): PaymentActionResult;
}

abstract class BasePaymentState {
  constructor(
    protected readonly context: PaymentStateContext,
    protected readonly state: PaymentState,
  ) {}

  perform(
    action: PaymentAction,
    occurredAt: Date,
    reason?: string,
  ): PaymentActionResult {
    switch (action) {
      case 'holdFunds':
        return this.holdFunds(occurredAt, reason);
      case 'reject':
        return this.reject(occurredAt, reason);
      case 'markSentToBiller':
        return this.markSentToBiller(occurredAt, reason);
      case 'complete':
        return this.complete(occurredAt, reason);
      case 'fail':
        return this.fail(occurredAt, reason);
      case 'markUnknown':
        return this.markUnknown(occurredAt, reason);
      case 'refund':
        return this.refund(occurredAt, reason);
    }
  }

  holdFunds(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  reject(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  markSentToBiller(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  complete(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  fail(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  markUnknown(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  refund(_occurredAt: Date, _reason?: string): PaymentActionResult {
    void _occurredAt;
    void _reason;
    return { ok: false };
  }

  protected transition(
    toState: PaymentState,
    action: PaymentAction,
    occurredAt: Date,
    reason: string | null = null,
  ): PaymentActionResult {
    return this.context.transition(
      this.state,
      toState,
      action,
      occurredAt,
      reason,
    );
  }
}

class InitiatedPaymentState extends BasePaymentState {
  holdFunds(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.FUNDS_HELD,
      'holdFunds',
      occurredAt,
    );
  }

  reject(occurredAt: Date, reason?: string): PaymentActionResult {
    if (!hasReason(reason)) {
      return { ok: false };
    }
    return this.transition(
      PaymentState.REJECTED,
      'reject',
      occurredAt,
      reason,
    );
  }
}

class FundsHeldPaymentState extends BasePaymentState {
  markSentToBiller(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.SENT_TO_BILLER,
      'markSentToBiller',
      occurredAt,
    );
  }
}

class SentToBillerPaymentState extends BasePaymentState {
  complete(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.COMPLETED,
      'complete',
      occurredAt,
    );
  }

  fail(occurredAt: Date, reason?: string): PaymentActionResult {
    if (!hasReason(reason)) {
      return { ok: false };
    }
    return this.transition(
      PaymentState.FAILED,
      'fail',
      occurredAt,
      reason,
    );
  }

  markUnknown(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.UNKNOWN,
      'markUnknown',
      occurredAt,
    );
  }
}

class CompletedPaymentState extends BasePaymentState {}

class RejectedPaymentState extends BasePaymentState {}

class FailedPaymentState extends BasePaymentState {
  refund(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.REFUNDED,
      'refund',
      occurredAt,
    );
  }
}

class UnknownPaymentState extends BasePaymentState {
  complete(occurredAt: Date): PaymentActionResult {
    return this.transition(
      PaymentState.COMPLETED,
      'complete',
      occurredAt,
    );
  }

  fail(occurredAt: Date, reason?: string): PaymentActionResult {
    if (!hasReason(reason)) {
      return { ok: false };
    }
    return this.transition(
      PaymentState.FAILED,
      'fail',
      occurredAt,
      reason,
    );
  }
}

class RefundedPaymentState extends BasePaymentState {}

export class PaymentStateMachine implements PaymentStateContext {
  private currentState: PaymentState;
  private currentHandler: BasePaymentState;
  private readonly handlers: Record<PaymentState, BasePaymentState>;

  constructor(initialState: PaymentState) {
    this.currentState = initialState;
    this.handlers = {
      [PaymentState.INITIATED]: new InitiatedPaymentState(this, PaymentState.INITIATED),
      [PaymentState.FUNDS_HELD]: new FundsHeldPaymentState(this, PaymentState.FUNDS_HELD),
      [PaymentState.SENT_TO_BILLER]: new SentToBillerPaymentState(
        this,
        PaymentState.SENT_TO_BILLER,
      ),
      [PaymentState.COMPLETED]: new CompletedPaymentState(this, PaymentState.COMPLETED),
      [PaymentState.REJECTED]: new RejectedPaymentState(this, PaymentState.REJECTED),
      [PaymentState.FAILED]: new FailedPaymentState(this, PaymentState.FAILED),
      [PaymentState.UNKNOWN]: new UnknownPaymentState(this, PaymentState.UNKNOWN),
      [PaymentState.REFUNDED]: new RefundedPaymentState(this, PaymentState.REFUNDED),
    };
    this.currentHandler = this.handlers[initialState];
  }

  get state(): PaymentState {
    return this.currentState;
  }

  perform(
    action: PaymentAction,
    occurredAt: Date,
    reason?: string,
  ): PaymentActionResult {
    return this.currentHandler.perform(action, occurredAt, reason);
  }

  transition(
    fromState: PaymentState,
    toState: PaymentState,
    action: PaymentAction,
    occurredAt: Date,
    reason: string | null,
  ): PaymentActionResult {
    if (this.currentState !== fromState) {
      return { ok: false };
    }

    this.currentState = toState;
    this.currentHandler = this.handlers[toState];

    return {
      ok: true,
      fromState,
      toState,
      event: action,
      reason,
      occurredAt,
    };
  }
}

function hasReason(reason: string | undefined): reason is string {
  return reason !== undefined && reason.trim().length > 0;
}
