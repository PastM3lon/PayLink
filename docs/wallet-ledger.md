# Wallet ledger sign convention

Ledger amounts are stored as positive `DECIMAL(19,2)` magnitudes. The entry
type determines each amount's effect; balances are always derived from ledger
entries and are never stored on the wallet.

| Ledger entry type | Available balance | Held balance |
| --- | ---: | ---: |
| `TOP_UP` | `+amount` | no change |
| `HOLD` | `-amount` | `+amount` |
| `RELEASE` | `+amount` | `-amount` |
| `FINAL_CHARGE` | no change | `-amount` |
| `FEE_INCOME` | `+amount` | no change |
| `COMMISSION` | `+amount` | no change |

For each wallet, `available` is the sum of the available effects above and
`held` is the sum of the held effects. A final charge consumes funds already
reserved by a hold, so it reduces held funds and the posted ledger balance
without reducing available funds a second time.
