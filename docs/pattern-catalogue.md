# Pattern catalogue

The five required patterns and their evidence are mapped below. “Implemented”
means the implementation files are present in this checkout; it does not claim
that every optional module or deployment path is complete. No unmerged B/C/D
code is assumed; absent snippets or artifacts are marked omitted or pending.

| Required pattern | Owner | Folder / implementation mapping | Status | Full note and before-code evidence |
|---|---|---|---|---|
| Chain of Responsibility | Member A | `src/modules/fraud/`: `fraud-chain.ts`, `fraud.module.ts`, and `rules/` | Implemented | [fraud-chain.md](fraud-chain.md). It includes the actual former pass-through stub. Its Member B handoff is historical; the sentence saying payment creation was not implemented should not be read as current status. |
| State | Member B | `src/modules/payment-processing/payment-state-machine.ts` | Implemented | [state-pattern-note.md](patterns/state-pattern-note.md). No earlier committed implementation is included in the note; the before-code snippet is omitted rather than reconstructed. |
| Strategy | Member B | `src/modules/fees/`: `fee-strategy.ts`, `fee-calculator.ts`, and `configuration-fee-configuration.ts` | Implemented | [strategy-pattern-note.md](patterns/strategy-pattern-note.md). The note describes earlier defaults, but does not preserve the exact earlier source; no before-code snippet is reconstructed. |
| Adapter | Member C | `src/modules/biller-integration/`: `biller-adapter.interface.ts`, `electroco.adapter.ts`, `aquaco.adapter.ts`, `topupnet.adapter.ts`, `biller-adapter.factory.ts`, and `biller-integration.service.ts` | Implemented | Full concise note below. No pre-Adapter source or verbatim historical prompt is available here; both are explicitly omitted/summarized. |
| Observer | Member D | `src/shared/` event publisher; `src/modules/notifications/` observers and subscription | Implemented | [observer-pattern-note.md](patterns/observer-pattern-note.md). Its before-code example is explicitly illustrative, not committed source. |

## Adapter — Biller Integration

**Problem.** ElectroCo, AquaCo, and TopUpNet use different provider contracts.
Payment Processing needs a stable interface and should not contain provider
protocol details.

**Code before.** No pre-Adapter implementation is present in the current
repository or the linked notes. The historical before-code snippet is omitted.

**AI prompt and answer summary.** This is a summary, not a verbatim prompt:
implement a shared biller-adapter contract for inquiry, payment, and status
queries; keep provider-specific HTTP/XML/JSON formats in their own adapters;
normalize results; and select adapters without putting provider details in
Payment Processing. The implemented interface is
[`biller-adapter.interface.ts`](../src/modules/biller-integration/biller-adapter.interface.ts);
the provider implementations are
[`electroco.adapter.ts`](../src/modules/biller-integration/electroco.adapter.ts),
[`aquaco.adapter.ts`](../src/modules/biller-integration/aquaco.adapter.ts), and
[`topupnet.adapter.ts`](../src/modules/biller-integration/topupnet.adapter.ts).
[`BillerIntegration`](../src/modules/biller-integration/biller-integration.service.ts)
applies configured timeouts and resolves provider URLs. The
[`BillerAdapterFactory`](../src/modules/biller-integration/biller-adapter.factory.ts)
selects protocol adapters and supports a named adapter such as GasCo.

**Critique and trade-offs.** The common interface keeps provider protocols
behind Biller Integration, but provider-specific differences still require
careful normalization and adapter tests. Protocol selection is sufficient for
the current providers; named selection is needed when a provider such as GasCo
shares a protocol. Adding a new protocol may also require changing the
`BillerProtocol` enum and its migration, so “adapter-only” applies only when
the existing protocol/configuration model is sufficient.

**Final implementation and folder mapping.** The adapter contract, concrete
providers, factory, and facade all live under
[`src/modules/biller-integration/`](../src/modules/biller-integration/).
Relevant evidence files include
[`biller-integration.spec.ts`](../src/modules/biller-integration/biller-integration.spec.ts),
[`electroco.v2.adapter.spec.ts`](../src/modules/biller-integration/electroco.v2.adapter.spec.ts),
and
[`hardcase8-new-biller.spec.ts`](../src/modules/biller-integration/hardcase8-new-biller.spec.ts).
These links identify evidence; no new test result is claimed here.

## Supporting patterns (not counted among the five)

| Pattern | Owner / folder | Status and mapping |
|---|---|---|
| Factory | Member C — `src/modules/biller-integration/` | Implemented as [`BillerAdapterFactory`](../src/modules/biller-integration/biller-adapter.factory.ts); it selects a concrete adapter. It is supporting the Adapter pattern, not an additional required pattern. |
| Command | Not assigned | No distinct Command-pattern implementation or full note is evidenced in this catalogue. Treat it as unverified/pending owner evidence; do not count it among the five. |
