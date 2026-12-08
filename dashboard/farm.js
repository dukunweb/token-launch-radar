/* Launch Radar farm plans. Like model.js this runs in the page and in main.ts, so the plan a reader
 * sees is the plan board.json carries. Every step is priced (USD) and timed (minutes), from the
 * protocol's own chain, sector, TVL and implied value; nothing is written per protocol name.
 */
(function (root) {
  'use strict';

  var FARM = {
    community_share: 0.075, // share of an implied launch value assumed to go to users (5-15% is usual)
    season_days: 180,       // a points season the deposit is assumed to be weighed against
    size_of_tvl: 2e-6,      // a ticket is 0.0002% of TVL, between the min and max below
    ticket_min: 250,
    ticket_max: 10000,
  };

  /* A typical transaction's cost on each chain, in USD; L2s and alt-L1s default to cents. */
  var GAS = {
    Ethereum: 3.5, Bitcoin: 2.5, Tron: 1.2, Binance: 0.08, Polygon: 0.02, Avalanche: 0.05, Solana: 0.01,
    Sui: 0.01, Aptos: 0.01, Stellar: 0.001, Algorand: 0.002, Ripple: 0.001, 'Hyperliquid L1': 0.01,
    Base: 0.03, Arbitrum: 0.04, Optimism: 0.03, Ink: 0.02, Unichain: 0.02, Monad: 0.02, Mantle: 0.03,
    Plasma: 0.01, Bittensor: 0.02, Flare: 0.02, Berachain: 0.03, Sonic: 0.02, 'zkSync Era': 0.05,
  };
  function gasOf(chain) { return GAS[chain] !== undefined ? GAS[chain] : 0.05; }

  /* Of a protocol's three biggest chains, the cheapest one to farm on. */
  function farmChain(p) {
    var best = p.chains[0] || 'Ethereum';
    p.chains.slice(0, 3).forEach(function (c) { if (gasOf(c) < gasOf(best)) best = c; });
    return best;
  }

  function round5(x) { return Math.round(x / 50) * 50; }
  function usd(x) { return x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : x >= 1 ? '$' + x.toFixed(2) : x > 0 ? '$' + x.toFixed(3) : '$0'; }
  function short(x) { return x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M' : usd(x); }
  function dur(min) { return min >= 1440 ? Math.round(min / 1440) + ' days' : min >= 60 ? (min / 60).toFixed(min % 60 ? 1 : 0) + ' h' : min + ' min'; }

  /* What a reader does in each sector: the asset, the core action, the weekly action. */
  var PLAYS = {
    'Vaults & curation': { asset: 'USDC', act: function (n, t, c) { return 'Deposit ' + t + " into " + n + "'s largest USDC vault on " + c + ' (the one holding the most TVL, not the highest APY) and keep the vault shares in this wallet'; }, txs: 2, mins: 10, weekly: 'top up or re-deposit a small amount into the same vault', wtx: 1 },
    'Lending & credit': { asset: 'USDC', act: function (n, t, c) { return 'Supply ' + t + ' USDC to ' + n + ' on ' + c + ', then borrow a quarter of it in another stablecoin and keep the health factor above 2.0'; }, txs: 3, mins: 20, weekly: 'repay and re-borrow a small amount so supply and borrow both show activity', wtx: 2 },
    'Stablecoins & basis': { asset: 'USDC', act: function (n, t, c) { return 'Mint ' + t + ' of ' + n + "'s dollar product on " + c + ' and stake it in its yield wrapper, the position its points are counted on'; }, txs: 3, mins: 15, weekly: 'move a slice of the stake into its main DEX pool and back', wtx: 2 },
    'Trading venues': { asset: 'USDC', act: function (n, t, c) { return 'Put half of ' + t + ' into the deepest stablecoin or major pair on ' + n + ' (' + c + ') and keep the rest as trading margin'; }, txs: 3, mins: 20, weekly: 'trade about twice your margin in volume with limit orders, which pay the lowest fees', wtx: 4 },
    'Real-world assets': { asset: 'USDC', act: function (n, t, c) { return 'Finish ' + n + "'s onboarding (KYC where it asks), then buy " + t + ' of its main tokenised fund on ' + c + ' and hold the receipt token'; }, txs: 2, mins: 1440, weekly: 'check the fund\'s NAV and reinvest the payout it distributes', wtx: 1 },
    'Restaking & BTC': { asset: 'BTC or the chain\'s native coin', act: function (n, t, c) { return 'Stake ' + t + ' of BTC or the native coin through ' + n + ' on ' + c + ' and delegate to an operator with a public track record'; }, txs: 3, mins: 25, weekly: 'claim and restake the rewards so the position compounds', wtx: 2 },
    'Chains & infra': { asset: "the chain's native coin", act: function (n, t, c) { return 'Bridge ' + t + ' onto ' + c + ' and use ' + n + ' for real activity: one payment, one swap and one deposit into its largest app'; }, txs: 4, mins: 30, weekly: 'make one payment or swap through it', wtx: 2 },
    Other: { asset: 'USDC', act: function (n, t, c) { return 'Deposit ' + t + ' into ' + n + "'s main product on " + c + ' and keep the receipt in this wallet'; }, txs: 2, mins: 15, weekly: 'make one deposit or swap through it', wtx: 1 },
  };

  /* The plan for one board row: steps, each with its cost and time, plus the farm's economics. */
  function farmPlan(r) {
    var chain = farmChain(r), gas = gasOf(chain), play = PLAYS[r.sector] || PLAYS.Other;
    var age = r.value.age_days;
    var hold = age === null ? 90 : age < 180 ? 120 : age > 540 ? 60 : 90; // young programs run longer seasons
    var every = gas >= 1 ? 30 : 7, visits = Math.round(hold / every);   // costly gas: touch it monthly
    var bridge = chain === 'Ethereum' || chain === 'Bitcoin' ? 0 : 1.5;
    var txs = 1 + play.txs + play.wtx * visits + 2 + 1;                  // fund, act, revisit, exit, claim
    var cash = bridge + gas * txs;
    var perDollar = r.implied_value_usd * FARM.community_share / r.tvl_usd * Math.min(1, hold / FARM.season_days);
    var breakeven = cash / perDollar;
    var ticket = Math.min(FARM.ticket_max, Math.max(FARM.ticket_min, round5(r.tvl_usd * FARM.size_of_tvl), Math.ceil(breakeven * 2 / 50) * 50));
    var share = ticket / r.tvl_usd, drop = ticket * perDollar;
    var n = r.name, t = usd(ticket), tvl = short(r.tvl_usd);
    var steps = [
      { do: 'Make a fresh wallet just for ' + n + ' and fund it with ' + t + ' of ' + play.asset + ' plus ' + usd(Math.max(1, gas * txs * 1.5)) + ' of gas on ' + chain + (bridge ? ', bridging in from an exchange or mainnet' : ''), usd: bridge + gas, min: 20 },
      { do: play.act(n, t, chain), usd: gas * play.txs, min: play.mins },
      { do: (every === 7 ? 'Each week' : 'Once a month, as gas on ' + chain + ' is dear') + ', ' + play.weekly + ', so the wallet shows up in every snapshot (' + visits + ' visits)', usd: gas * play.wtx * visits, min: 5 * visits },
      { do: 'Hold the position ' + hold + ' days. ' + t + ' is ' + (share * 100).toPrecision(2) + '% of ' + n + "'s " + tvl + ' TVL, so it earns that share of whatever goes to users; the deposit keeps earning its own yield meanwhile', usd: 0, min: 0, wait: hold, note: 'the risk is the deposit, not a fee' },
      { do: "Exit rule: withdraw if TVL falls 25% below today's " + tvl + ', or if gas has eaten the expected ' + usd(drop) + ' drop (it pays from a ' + usd(breakeven) + ' ticket)', usd: gas * 2, min: 10 },
      { do: 'Claim only from the link on ' + n + "'s own site; never sign a token approval to claim, and sell or keep per your own plan", usd: gas, min: 10 },
    ];
    var cost = steps.reduce(function (s, x) { return s + x.usd; }, 0);
    var mins = steps.reduce(function (s, x) { return s + x.min; }, 0);
    var net = drop - cost;
    var verdict = net > cost * 2 ? 'pays' : net > 0 ? 'thin' : 'gas-bound';
    return { chain: chain, gas: gas, ticket: ticket, hold: hold, every: every, share: share, drop: drop, cost: cost, minutes: mins, net: net, breakeven: breakeven, apr: perDollar * 365 / hold, verdict: verdict, steps: steps };
  }

  /* A step as board.json carries it: one sentence with its cost and time. */
  function stepText(s) { return s.do + '. Cost: ' + usd(s.usd) + (s.note ? ' (' + s.note + ')' : '') + '. Time: ' + (s.wait ? s.wait + ' days of holding, no work' : dur(s.min)) + '.'; }

  root.RadarFarm = { FARM: FARM, GAS: GAS, gasOf: gasOf, farmChain: farmChain, farmPlan: farmPlan, stepText: stepText, usd: usd, short: short, dur: dur };
})(typeof globalThis !== 'undefined' ? globalThis : this);
