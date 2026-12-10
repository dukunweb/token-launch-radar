# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/dukunweb/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/dukunweb/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar** reads a sealed DefiLlama snapshot, finds the protocols that record no token and are not a wrapped, staked or bridged product of one that trades, and ranks them by what a token would be worth if the record stayed as it is. Every row carries a farm plan with a price and a time on each step.

- **Value model, calibrated on the same snapshot.** `implied = TVL × sector multiple × momentum × runway`. The sector multiple is the median market cap / TVL of the snapshot's own trading protocols in that sector, shrunk toward the market median so thin sectors cannot swing the board; the band is the comps' quartiles. A size curve, fitted on the same comps (b ≈ −0.50), lowers the multiple for big protocols. Momentum reads the 7-day TVL change (capped), runway reads how long DefiLlama has tracked the protocol with no token. No protocol is named in the code.
- **Tested held out.** `heldOut()` hides comps (5 folds, and walk-forward on the newest third by listing date), refits and predicts their market caps: median miss ×4.30 for a flat market multiple, ×3.55 by sector, ×2.81 with the size curve, ×2.75 with momentum (walk-forward ×4.64 → ×3.21). A test fails if a layer stops earning its place. Runway cannot be tested on comps whose token already trades, and the page says so.
- **One model, two runtimes.** `dashboard/model.js` and `dashboard/farm.js` run in Node (through `node:vm`, from `main.ts`) to write `board.json`, and in the page to draw it; the page checks its own total against `board.json` and says so in the header.
- **Peer odds and rank ranges.** A logistic fit over the snapshot's 442 app protocols gives each pre-token row the share of look-alikes (TVL, years tracked, 7-day change) that already carry a token: held-out AUC 0.785 (TVL alone 0.552; walk-forward 0.651). Each rank carries its 10th–90th percentile over 200 seeded bootstrap refits of the comps.
- **Farm plans with numbers.** The cheapest of each protocol's top chains, a ticket sized to its TVL and to the gas, monthly instead of weekly visits where gas is dear, an exit rule, the expected drop (implied value × 7.5% to users × your share of TVL) and the ticket at which it pays for its gas.
- **A page to use.** Tabs for all pre-token / watchlist / beyond the watchlist / trading tokens (the comps) / set aside (with the reason), search, sector, chain, TVL and momentum filters, sortable columns, a polar radar (centre = highest implied value), and a detail view per protocol with the valuation waterfall, its nearest comps and the farm plan with a ticket calculator. All state is in the URL hash.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
open out/dashboard/index.html            # no network needed
RADAR_SNAPSHOT=<kit>/input/snapshot.json node --test tests/
sh tools/shoot.sh                        # the three screenshots, with headless Chrome
```

Implied value is a model, not a price or a forecast that a token will launch. A protocol here *records* no token on DefiLlama; it may still have one.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
