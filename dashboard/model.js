/* Launch Radar value model. One file, two runtimes: main.ts runs it in Node (node:vm) to write
 * board.json, and the page runs the same file to draw the board, so every number on screen is the
 * number in board.json. It reads only the snapshot's own figures; no protocol name is special-cased.
 *
 *   multiple = the sector's median market cap / TVL among protocols whose token trades,
 *              shrunk toward the all-market median by sample size (comps in this very snapshot)
 *   momentum = 1 + 1.5 x clamp(change_7d, -25%, +40%)        (0.625 .. 1.60)
 *   runway   = 0.75 + 0.45 x min(days tracked with no token, 900) / 900   (0.75 .. 1.20)
 *   implied  = TVL x multiple x momentum x runway
 */
(function (root) {
  'use strict';

  var MODEL = {
    version: 'radar-comps-2',
    shrink_k: 4,            // pseudo-comps of the market median mixed into every sector
    multiple_min: 0.03,
    multiple_max: 2.5,
    growth_floor: -25,
    growth_cap: 40,
    growth_weight: 1.5,
    runway_floor: 0.75,
    runway_range: 0.45,
    runway_days: 900,
    unknown_age_runway: 0.9,
    comp_ratio_min: 0.002,  // a comp's mcap/TVL outside these is a data error, not a comp
    comp_ratio_max: 60,
  };

  /* Sectors pool DefiLlama's 50-odd categories so each has enough trading comps. */
  var SECTORS = {
    'Vaults & curation': ['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Leveraged Farming', 'Farm', 'Options Vault', 'Indexes'],
    'Lending & credit': ['Lending', 'CDP', 'CDP Manager', 'Collateral Markets', 'Collateral Management', 'Uncollateralized Lending'],
    'Stablecoins & basis': ['Basis Trading', 'Dual-Token Stablecoin', 'Stablecoin Wrapper', 'Algo-Stables', 'Stablecoin Issuer', 'Reserve Currency'],
    'Trading venues': ['Dexs', 'Derivatives', 'Options', 'Prediction Market', 'Interest Rate Derivatives', 'OTC Marketplace', 'Synthetics', 'NFT Marketplace'],
    'Real-world assets': ['RWA', 'CeDeFi'],
    'Restaking & BTC': ['Restaking', 'Staking Pool', 'Anchor BTC', 'Decentralized BTC', 'Governance Incentives'],
    'Chains & infra': ['Chain', 'Payments', 'Privacy', 'Cross Chain Bridge', 'Crypto Card Issuer', 'Insurance', 'AI Agents', 'Decentralized AI', 'Launchpad', 'Token Locker', 'DOR'],
  };
  var DERIVATIVE_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
  var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
  var WRAP_WORD = /\b(wrapped|staked|staking)\b/i;
  var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

  var sectorByCat = {};
  Object.keys(SECTORS).forEach(function (s) { SECTORS[s].forEach(function (c) { sectorByCat[c] = s; }); });

  function sectorOf(p) { return sectorByCat[p.category] || 'Other'; }

  function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

  function daysBetween(asOf, day) {
    if (!day) return null;
    var d = (Date.parse(asOf + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400000;
    return isFinite(d) ? Math.max(0, Math.floor(d)) : null;
  }

  /* Why a protocol is or is not a pre-token launch candidate. null = a candidate. */
  function screen(p) {
    if (p.mcap_usd) return 'Token trades';
    if (p.gecko_id !== null || p.symbol !== null) return 'Token recorded (' + (p.symbol || p.gecko_id) + ')';
    if (DERIVATIVE_CATS.indexOf(p.category) >= 0) return p.category + ': a product of a trading token';
    if (VERSIONED.test(p.name)) return 'Versioned pool of a parent protocol';
    if (WRAP_WORD.test(p.name)) return 'Wrapped or staked product';
    if (EXCHANGE.test(p.name)) return "An exchange's product";
    return null;
  }

  /* Why a trading protocol is not used as a comp; null = it is one. */
  function compExclusion(p) {
    if (!p.mcap_usd || !p.tvl_usd) return 'no market cap';
    if (DERIVATIVE_CATS.indexOf(p.category) >= 0) return p.category + ': not an app';
    if (VERSIONED.test(p.name)) return "versioned pool: the cap is its parent's";
    var r = p.mcap_usd / p.tvl_usd;
    if (r < MODEL.comp_ratio_min || r > MODEL.comp_ratio_max) return 'outlier ratio';
    return null;
  }

  function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    var i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
  }

  /* Comparable valuations: every protocol whose token trades, its market cap over its TVL. */
  function compsTable(protocols) {
    var all = [], bySector = {};
    protocols.forEach(function (p) {
      if (compExclusion(p) !== null) return;
      var r = p.mcap_usd / p.tvl_usd;
      var s = sectorOf(p), lr = Math.log(r);
      all.push(lr);
      (bySector[s] = bySector[s] || []).push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, ratio: r, lr: lr });
    });
    all.sort(function (a, b) { return a - b; });
    var m50 = quantile(all, 0.5), m25 = quantile(all, 0.25), m75 = quantile(all, 0.75);
    var k = MODEL.shrink_k, table = {};
    Object.keys(SECTORS).concat(['Other']).forEach(function (s) {
      var list = (bySector[s] || []).sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
      var lrs = list.map(function (c) { return c.lr; }).sort(function (a, b) { return a - b; });
      var n = lrs.length;
      function blend(q, market) { return Math.exp(n ? (n * quantile(lrs, q) + k * market) / (n + k) : market); }
      table[s] = {
        sector: s, n: n, comps: list,
        raw_median: n ? Math.exp(quantile(lrs, 0.5)) : null,
        multiple: clamp(blend(0.5, m50), MODEL.multiple_min, MODEL.multiple_max),
        low: clamp(blend(0.25, m25), MODEL.multiple_min, MODEL.multiple_max),
        high: clamp(blend(0.75, m75), MODEL.multiple_min, MODEL.multiple_max),
      };
    });
    return { market: { n: all.length, median: Math.exp(m50), q1: Math.exp(m25), q3: Math.exp(m75) }, sectors: table };
  }

  /* The value model: TVL x sector multiple x momentum x runway, with the band from the comps' quartiles. */
  function impliedValue(p, asOf, comps) {
    var c = comps.sectors[sectorOf(p)];
    var growth = clamp(p.change_7d === null ? 0 : p.change_7d, MODEL.growth_floor, MODEL.growth_cap);
    var momentum = 1 + MODEL.growth_weight * growth / 100;
    var age = daysBetween(asOf, p.listed_at);
    var runway = age === null ? MODEL.unknown_age_runway : MODEL.runway_floor + MODEL.runway_range * Math.min(age, MODEL.runway_days) / MODEL.runway_days;
    var k = p.tvl_usd * momentum * runway;
    return {
      multiple: c.multiple, momentum: momentum, runway: runway, growth: growth, age_days: age,
      implied: Math.max(1, Math.round(k * c.multiple)),
      low: Math.max(1, Math.round(k * c.low)),
      high: Math.max(1, Math.round(k * c.high)),
    };
  }

  /* The whole radar: candidates ranked by implied value, trading comps and the set-aside list. */
  function buildRadar(snap) {
    var comps = compsTable(snap.protocols);
    var watch = {};
    snap.watchlist.forEach(function (s) { watch[s] = true; });
    var rows = [], live = [], aside = [];
    snap.protocols.forEach(function (p) {
      var why = watch[p.slug] ? null : screen(p);
      var base = { slug: p.slug, name: p.name, category: p.category, sector: sectorOf(p), chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at };
      if (why === null) {
        var v = impliedValue(p, snap.as_of, comps);
        base.watchlist = !!watch[p.slug];
        base.tier = base.watchlist ? 'watchlist' : (p.tvl_usd >= snap.floor_usd ? 'above floor' : 'early');
        base.value = v;
        base.implied_value_usd = v.implied;
        rows.push(base);
      } else if (p.mcap_usd) {
        base.mcap_usd = p.mcap_usd; base.symbol = p.symbol; base.ratio = p.mcap_usd / p.tvl_usd; base.comp = compExclusion(p);
        live.push(base);
      } else {
        base.reason = why; base.symbol = p.symbol;
        aside.push(base);
      }
    });
    rows.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1); });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    live.sort(function (a, b) { return b.mcap_usd - a.mcap_usd; });
    aside.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    return { as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, model: MODEL, comps: comps, rows: rows, live: live, aside: aside };
  }

  root.RadarModel = { MODEL: MODEL, SECTORS: SECTORS, sectorOf: sectorOf, screen: screen, compExclusion: compExclusion, compsTable: compsTable, impliedValue: impliedValue, buildRadar: buildRadar, daysBetween: daysBetween };
})(typeof globalThis !== 'undefined' ? globalThis : this);
