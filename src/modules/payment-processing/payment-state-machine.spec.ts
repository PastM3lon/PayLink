import { PaymentState } from '@prisma/client';
import {
  PaymentStateMachine,
  type PaymentAction,
} from './payment-state-machine';

const actions: readonly PaymentAction[] = [
  'holdFunds',
  'reject',
  'markSentToBiller',
  'complete',
  'fail',
  'markUnknown',
  'refund',
];

const states = [
  PaymentState.INITIATED,
  PaymentState.FUNDS_HELD,
  PaymentState.SENT_TO_BILLER,
  PaymentState.COMPLETED,
  PaymentState.REJECTED,
  PaymentState.FAILED,
  PaymentState.UNKNOWN,
  PaymentState.REFUNDED,
] as const;

const allowedTransitions: ReadonlyArray<{
  fromState: PaymentState;
  action: PaymentAction;
  toState: PaymentState;
}> = [
  {
    fromState: PaymentState.INITIATED,
    action: 'holdFunds',
    toState: PaymentState.FUNDS_HELD,
  },
  {
    fromState: PaymentState.INITIATED,
    action: 'reject',
    toState: PaymentState.REJECTED,
  },
  {
    fromState: PaymentState.FUNDS_HELD,
    action: 'markSentToBiller',
    toState: PaymentState.SENT_TO_BILLER,
  },
  {
    fromState: PaymentState.SENT_TO_BILLER,
    action: 'complete',
    toState: PaymentState.COMPLETED,
  },
  {
    fromState: PaymentState.SENT_TO_BILLER,
    action: 'fail',
    toState: PaymentState.FAILED,
  },
  {
    fromState: PaymentState.SENT_TO_BILLER,
    action: 'markUnknown',
    toState: PaymentState.UNKNOWN,
  },
  {
    fromState: PaymentState.UNKNOWN,
    action: 'complete',
    toState: PaymentState.COMPLETED,
  },
  {
    fromState: PaymentState.UNKNOWN,
    action: 'fail',
    toState: PaymentState.FAILED,
  },
  {
    fromState: PaymentState.FAILED,
    action: 'refund',
    toState: PaymentState.REFUNDED,
  },
];

const combinations = states.flatMap((state) =>
  actions.map((action) => ({
    state,
    action,
    allowed: allowedTransitions.find(
      (transition) =>
        transition.fromState === state && transition.action === action,
    ),
  })),
);

describe('PaymentStateMachine', () => {
  it('covers exactly 9 allowed and 47 refused combinations', () => {
    expect(combinations).toHaveLength(56);
    expect(combinations.filter(({ allowed }) => allowed)).toHaveLength(9);
    expect(combinations.filter(({ allowed }) => !allowed)).toHaveLength(47);
  });

  it.each(combinations)(
    '$state + $action',
    ({ state, action, allowed }) => {
      const occurredAt = new Date('2026-12-17T12:34:56.789Z');
      const reason = action === 'reject' || action === 'fail'
        ? 'A biller reason'
        : undefined;
      const machine = new PaymentStateMachine(state);

      const result = machine.perform(action, occurredAt, reason);

      if (allowed) {
        expect(result).toEqual({
          ok: true,
          fromState: state,
          toState: allowed.toState,
          event: action,
          reason: reason ?? null,
          occurredAt,
        });
        expect(machine.state).toBe(allowed.toState);
      } else {
        expect(result).toEqual({ ok: false });
        expect(machine.state).toBe(state);
      }
    },
  );

  it.each([
    {
      state: PaymentState.INITIATED,
      action: 'reject' as const,
    },
    {
      state: PaymentState.SENT_TO_BILLER,
      action: 'fail' as const,
    },
  ])('$state + $action is refused without a reason', ({ state, action }) => {
    const machine = new PaymentStateMachine(state);

    const result = machine.perform(action, new Date('2026-12-17T12:34:56.789Z'));

    expect(result).toEqual({ ok: false });
    expect(machine.state).toBe(state);
  });
});
