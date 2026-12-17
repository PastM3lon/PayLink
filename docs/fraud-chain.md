# Fraud chain implementation note

## Before

The original chain was a fail-open stub:

```ts
async evaluate(_ctx: FraudContext, _tx?: Tx): Promise<FraudResult> {
  return { passed: true, blockAccount: false };
}
```

It did not inspect the payer, validate the bill amount, read daily activity,
or count previous attempts.

## AI refactoring prompt

> Replace the pass-through fraud check with a Chain of Responsibility. Keep
> `FraudChain.evaluate(ctx, tx?)`, pass one transaction to every ordered rule,
> stop on the first failure, use Decimal for amounts, use Cairo calendar bounds
> for daily totals, and persist velocity blocks and SYSTEM audit records in the
> caller's transaction.

## AI answer

The implementation defines a `FraudRule` contract and runs
`BlockedAccountRule`, `AmountRangeRule`, `DailyLimitRule`, and `VelocityRule` in
that order. The daily query sums bill amounts for eligible states only; the
velocity rule counts all prior payment rows in the configured time window and
commits the block and audit record together. When no transaction is supplied,
the chain opens one around the entire rule sequence.

## Critique

A successful default result is unsafe as a production fraud decision. Querying
daily totals or attempts outside the caller's transaction can also race with a
concurrent payment. Tests therefore enforce short-circuiting, the module's
exact order, transaction propagation, inclusive Decimal boundaries, exclusion
of the current payment ID, and the persisted velocity block/audit behavior.
Payment creation itself is not implemented in this repository yet, so the
replay helper only performs the pre-create lookup; the payment orchestrator
must call it before inserting a payment and handle the unique-key race.

## Final chain shape

```ts
for (const rule of rules) {
  const result = await rule.evaluate(ctx, tx);
  if (!result.passed) return result;
}
return { passed: true, blockAccount: false };
```

## Chain of Responsibility

The fraud chain lives in `src/modules/fraud/fraud-chain.ts`; rule order is
registered in `src/modules/fraud/fraud.module.ts` as blocked account, amount
range, daily limit, then velocity. It passes the same transaction to each rule
and stops at the first rejection.

## Member B handoff

- **B-4:** Create the payment in `Initiated` before evaluating fraud; pass its
  ID as `excludePaymentId`. The daily query uses the paying account, Cairo day
  bounds, eligible states, and `Payment.amount` (not fee or total), all through
  the same `tx`.
- **B-5:** Return `remainingAllowance` on a daily-limit rejection. For agent
  payments, pass the agent's account as `payerAccountId`, not the customer.
- **B-6:** Lock the payer wallet, evaluate, then persist a rejected payment
  without throwing. Commit the transaction so the velocity block and SYSTEM
  audit survive; rejected prior attempts count.
- **B-7:** Call `findPaymentReplay(tx, customerId, idempotencyKey)` before
  creating a `Payment`. For concurrent duplicate requests, catch the unique
  key conflict and reread the existing record in a fresh transaction.
- **B-8:** Import `FraudChain` from the fraud module barrel. `FraudModule` is
  registered in `AppModule`; keep the published rule order unchanged.
- **B-9:** `PaymentFraudHoldService` locks the payer wallet, evaluates the
  chain, and either records rejection or places the hold and advances the
  payment in one transaction. Payment creation and the subsequent biller
  orchestration remain outside this service.
