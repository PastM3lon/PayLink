# Wallet hold stress evidence

`wallet-hold-stress-report.json` was produced by running the 15-round,
15-concurrent-holds-per-round MySQL integration stress test:

```sh
npm test -- --runInBand src/modules/accounts-wallet/wallet.hold-stress.int.spec.ts
```

Across 225 attempts, 15 holds succeeded and 210 returned insufficient funds.
There were no rejected transactions, lock-wait timeouts, or negative balances;
each round finished with EGP 400.00 available and EGP 600.00 held.
