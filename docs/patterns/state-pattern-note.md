# Pattern note: State (payment lifecycle)

## 1. The original prompt

> Implement the payment state machine (US-11) using the GoF State pattern.
>
> Read first: US-11 in `docs/requirements.md`,
> `docs/design/payment_state_diagram.puml`, the Payment classes in
> `docs/design/class_diagram.puml`, and the Payment and PaymentTransition
> models in `prisma/schema.prisma`.
>
> Where: `src/modules/payment-processing/payment-state-machine.ts`
> (the coverage config matches `*state-machine*`).
>
> Design:
> - One class per state (8), with a base class that refuses every action.
> - Actions: holdFunds, reject, markSentToBiller, complete, fail,
>   markUnknown, refund.
> - Name the action type PaymentAction. PaymentEvent already exists in
>   `src/shared/payment-events.ts` and means something else.
> - Use the PaymentState enum from `@prisma/client`.
> - An allowed action returns fromState, toState, event, reason and
>   occurredAt, matching PaymentTransition. reject and fail need a reason.
> - A refused action returns `{ ok: false }` with the state unchanged.
>   It does not throw.
> - Pure code: no database, wallet or biller calls. Pass the time in.
>
> Tests (write them first and show them failing): cover all 8 states x
> 7 actions. Exactly 9 combinations succeed and 47 are refused.
>
> Also add the state classes to the class diagram.
> Do not change the schema or other modules.
> Show me your plan before writing code.

## 2. The answer from the implementation

Implemented US-11 with the GoF State pattern:

- Added the state machine and eight state handlers in
  `src/modules/payment-processing/payment-state-machine.ts`.
- Added the state classes to `docs/design/class_diagram.puml`.
- Exercised all 56 state/action combinations: 9 allowed and 47 refused.
- Added checks that `reject` and `fail` are refused without a non-empty reason.
- Recorded test-first commit `d1a0ac1`; 59 targeted tests passed. Build, lint,
  and `git diff --check` passed, with the Prisma schema unchanged.

## 3. Critique

The recorded follow-up was a TypeScript diagnostic saying that
`@prisma/client` had no exported `PaymentState`. It was traced to stale
generated-client/editor state, not a defect in the State design: regenerating
Prisma Client and restarting the TypeScript server resolved it without a source
change.

There was no separate historical design critique for this pattern. Reviewing
the final implementation, the transition matrix is explicit in the test, but
each case starts from one initial state and performs one action; those tests do
not exercise multi-step paths in a single machine instance.

## 4. The final code

`PaymentStateMachine` owns the current enum state and a handler for each of the
eight states. `BasePaymentState` refuses every action by default; concrete
handlers implement only the allowed actions. When the machine accepts an
action, it checks that the handler's `fromState` is still current, updates its
state and handler, and returns transition details. Rejected actions return only
`{ ok: false }` and do not mutate the state. `reject` and `fail` require a
non-empty reason.

The machine is pure: it receives the timestamp from its caller and does not
perform persistence or money movement. The transition matrix lives in
[payment-state-machine.ts](../../src/modules/payment-processing/payment-state-machine.ts);
the 8-by-7 matrix and missing-reason cases are in
[payment-state-machine.spec.ts](../../src/modules/payment-processing/payment-state-machine.spec.ts).
The diagram is in [class_diagram.puml](../design/class_diagram.puml).
