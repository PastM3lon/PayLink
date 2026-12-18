# Pattern note: Strategy (fee calculation)

## 1. The original prompt

> Implement US-16 (fee calculation) in `src/fees/` of this NestJS project.
> Read US-16 in `docs/requirements.md` and the Fees classes in
> `docs/design/class_diagram.puml` first.
> - Strategy pattern: FeeStrategy with Fixed, Percentage and Tiered.
> - Use decimal.js (add it), round half-up to 2 decimals, no floats.
> - Fee values and promotions come through an interface with an
>   in-memory version. Do not edit the Prisma schema.
> - Promotion dates are inclusive, in Africa/Cairo time.
> - Write one test per acceptance criterion, AC-1 to AC-11.
> Out of scope: commission, payments, endpoints.
> Show me your plan before writing code.

## 2. The answer and later refinement

The first US-16 implementation added fixed, percentage, and tiered strategies,
Decimal-based half-up rounding, an injectable fee-configuration interface with
an in-memory implementation, inclusive Africa/Cairo promotion dates, NestJS
wiring, and acceptance-criterion tests. The original response reported 13
tests across three suites, build and lint passing, and no schema change.

When asked whether fee values were hard-coded, the answer acknowledged that
the initial defaults lived in `fees.module.ts`. The follow-up moved those
values to `config/fees.json`. Later, in the US-24 configuration work, the fee
configuration was made persistent and admin-editable via the existing
`ConfigurationService`; promotions moved to the existing database table, and
the module moved to `src/modules/fees/`. The latest implementation response
reported payment/fees tests, domain coverage, build, and lint passing.

## 3. Critique

The user's historical critique was: “did u hard code the values of our fees?”
The initial design met the Strategy and Decimal requirements, but the
production defaults were still embedded in Nest module wiring. Loading a JSON
file was an improvement, but required a restart and did not satisfy runtime
admin updates. US-24 addressed that gap by mapping fee keys to
`ConfigurationService` and reading promotions from the database.

One remaining trade-off in the final design is that `FeeCalculator` chooses
among the three strategy classes with a private type switch. That is a small,
closed set and keeps the arithmetic separate, but introducing a new strategy
type still requires updating that switch.

## 4. The final code

`FeeStrategy` defines one calculation contract over a Decimal amount and
string-valued parameters. `FixedFeeStrategy` returns a configured amount;
`PercentageFeeStrategy` applies a percentage and minimum; `TieredFeeStrategy`
selects the low or high configured fee at the threshold. These classes contain
the formulas and are independent of NestJS and persistence.

`FeeCalculator` asynchronously loads the rule, promotions, and configured
time zone. A matching active promotion makes the fee zero; otherwise the
calculator chooses the strategy for the configured rule type. It rounds fee,
bill amount, and total to two decimal places using `ROUND_HALF_UP`.
`ConfigurationFeeConfiguration` maps the existing admin fee keys into the
strategy parameters and maps database promotions into the date-aware
`Promotion` value object.

Implementation: [fee-strategy.ts](../../src/modules/fees/fee-strategy.ts),
[fee-calculator.ts](../../src/modules/fees/fee-calculator.ts),
[configuration-fee-configuration.ts](../../src/modules/fees/configuration-fee-configuration.ts),
[fee-configuration.ts](../../src/modules/fees/fee-configuration.ts), and
[promotion.ts](../../src/modules/fees/promotion.ts). Tests:
[fee-calculator.spec.ts](../../src/modules/fees/fee-calculator.spec.ts),
[configuration-fee-configuration.spec.ts](../../src/modules/fees/configuration-fee-configuration.spec.ts),
and [fee-configuration.int.spec.ts](../../src/modules/fees/fee-configuration.int.spec.ts).
