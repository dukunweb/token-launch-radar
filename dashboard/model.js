/* Launch Radar model: run by main.ts (node:vm) for board.json and by the page, so both show the same
 * numbers. It reads only the snapshot's own figures; no protocol name is special-cased.
 *
 *   multiple = sector median mcap / TVL of trading comps, shrunk to the market, x (TVL / median comp
 *              TVL)^b, the size curve: b is fitted on the same comps, as big protocols trade lower
 *   momentum = 1 + 0.5 x clamp(change_7d, -25%, +40%)        (0.875 .. 1.20)
 *   runway   = 0.75 + 0.45 x min(days tracked with no token, 900) / 900   (0.75 .. 1.20)
 *   implied  = TVL x multiple x momentum x runway
 */
(function (root) {
  'use strict';

  var MODEL = {
    version: 'radar-odds-4',
    shrink_k: 4,            // pseudo-comps of the market median mixed into every sector
    multiple_min: 0.03,
    multiple_max: 2.5,
    growth_floor: -25,
    growth_cap: 40,
    growth_weight: 0.5,     // 1.5 missed more held out
    size_min: -0.9,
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

  var dayMs = {};
  function ms(day) { return day in dayMs ? dayMs[day] : (dayMs[day] = Date.parse(day + 'T00:00:00Z')); }
  function daysBetween(asOf, day) {
    if (!day) return null;
    var d = (ms(asOf) - ms(day)) / 86400000;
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
  function compsTable(protocols, flat) {
    var all = [], bySector = {}, pts = [];
    protocols.forEach(function (p) {
      if (compExclusion(p) === null) pts.push([Math.log(p.tvl_usd), Math.log(p.mcap_usd / p.tvl_usd), p]);
    });
    /* Size curve: least-squares slope of log(mcap/TVL) on log(TVL) over every comp; flat = no curve. */
    var mx = pts.reduce(function (s, q) { return s + q[0]; }, 0) / pts.length, my = pts.reduce(function (s, q) { return s + q[1]; }, 0) / pts.length, sxy = 0, sxx = 0;
    pts.forEach(function (q) { sxy += (q[0] - mx) * (q[1] - my); sxx += (q[0] - mx) * (q[0] - mx); });
    var b = flat ? 0 : clamp(sxy / sxx, MODEL.size_min, 0);
    pts.forEach(function (q) {
      var p = q[2], s = sectorOf(p), lr = q[1] - b * (q[0] - mx);   // lr: the multiple at the median comp's TVL
      all.push(lr);
      (bySector[s] = bySector[s] || []).push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, ratio: Math.exp(q[1]), lr: lr });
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
    return { market: { n: all.length, median: Math.exp(m50), q1: Math.exp(m25), q3: Math.exp(m75) }, size: { b: b, ref_tvl: Math.exp(mx) }, sectors: table };
  }

  /* The value model: TVL x sector multiple x momentum x runway, with the band from the comps' quartiles. */
  function impliedValue(p, asOf, comps) {
    var c = comps.sectors[sectorOf(p)];
    var growth = clamp(p.change_7d === null ? 0 : p.change_7d, MODEL.growth_floor, MODEL.growth_cap);
    var momentum = 1 + MODEL.growth_weight * growth / 100;
    var age = daysBetween(asOf, p.listed_at);
    var runway = age === null ? MODEL.unknown_age_runway : MODEL.runway_floor + MODEL.runway_range * Math.min(age, MODEL.runway_days) / MODEL.runway_days;
    var sz = Math.pow(p.tvl_usd / comps.size.ref_tvl, comps.size.b), k = p.tvl_usd * momentum * runway * sz;
    return {
      multiple: c.multiple * sz, size: sz, momentum: momentum, runway: runway, growth: growth, age_days: age,
      implied: Math.max(1, Math.round(k * c.multiple)),
      low: Math.max(1, Math.round(k * c.low)),
      high: Math.max(1, Math.round(k * c.high)),
    };
  }

  /* Held-out test: hide a fifth of the comps (5 folds) or the newest third (walk-forward), refit,
   * predict the hidden market caps. Runway is left out: a comp's token already trades. */
  function heldOut(snap) {
    var all = snap.protocols.filter(function (p) { return compExclusion(p) === null; });
    var age = all.filter(function (p) { return p.listed_at; }).sort(function (a, b) { return a.listed_at < b.listed_at ? -1 : 1; });
    var tests = [0, 1, 2, 3, 4].map(function (k) { return all.filter(function (p, i) { return i % 5 === k; }); });
    var wf = age.slice(Math.floor(age.length * 2 / 3));
    var VARIANTS = { market: 'TVL × market median', sector: 'TVL × sector multiple', size: '+ size curve', model: '+ size + momentum (used)' };
    function run(test) {
      var hide = {}, out = {};
      test.forEach(function (p) { hide[p.slug] = 1; });
      var train = snap.protocols.filter(function (p) { return !hide[p.slug]; });
      var ct = { flat: compsTable(train, true), size: compsTable(train) };
      Object.keys(VARIANTS).forEach(function (v) {
        out[v] = test.map(function (p) {
          var x = impliedValue(p, snap.as_of, v === 'market' || v === 'sector' ? ct.flat : ct.size), f = x.runway * (v === 'model' ? 1 : x.momentum);
          if (v === 'market') f *= x.multiple / ct.flat.market.median;
          return { e: Math.abs(Math.log(x.implied / f / p.mcap_usd)), in: p.mcap_usd >= x.low / f && p.mcap_usd <= x.high / f };
        });
      });
      return out;
    }
    function stat(list) {
      var e = list.map(function (r) { return r.e; }).sort(function (a, b) { return a - b; });
      return { miss: Math.exp(quantile(e, 0.5)), band: list.filter(function (r) { return r.in; }).length / list.length };
    }
    var folds = tests.map(run), fwd = run(wf);
    return { n: all.length, wf_n: wf.length, wf_from: wf[0].listed_at, rows: Object.keys(VARIANTS).map(function (v) {
      return { id: v, label: VARIANTS[v], cv: stat([].concat.apply([], folds.map(function (f) { return f[v]; }))), wf: stat(fwd[v]) };
    }) };
  }

  /* Peer odds: a logistic fit, over every app protocol in the snapshot, of whether its token is on
   * record, from log TVL, years tracked and 7-day change. A pre-token row's odds are the share of
   * look-alikes that already have a token: a peer comparison, not a launch forecast. */
  function isApp(p) { return DERIVATIVE_CATS.indexOf(p.category) < 0 && !VERSIONED.test(p.name) && !WRAP_WORD.test(p.name) && !EXCHANGE.test(p.name); }
  function hasToken(p) { return p.mcap_usd || p.gecko_id !== null || p.symbol !== null ? 1 : 0; }
  function oddsX(p, asOf, k) {
    var a = daysBetween(asOf, p.listed_at);
    return [1, Math.log10(p.tvl_usd) - 7.5, a === null ? 0 : Math.min(a, 2500) / 365 - 1.5, a === null ? 1 : 0, clamp(p.change_7d || 0, MODEL.growth_floor, MODEL.growth_cap) / 20].slice(0, k || 5);
  }
  function fitOdds(list, asOf, k) {   // Newton steps on the log-likelihood, light L2: same weights every run
    var X = list.map(function (p) { return oddsX(p, asOf, k); }), m = X[0].length, w = X[0].map(function () { return 0; });
    for (var it = 0; it < 12; it++) {
      var H = w.map(function (_, j) { return w.map(function (_, c) { return j === c && j ? 1 : 0; }); }), g = w.map(function (v, j) { return j ? v : 0; });
      X.forEach(function (x, i) {
        var q = sigmoid(dot(x, w)), e = q - hasToken(list[i]);
        for (var j = 0; j < m; j++) { g[j] += e * x[j]; for (var c = 0; c < m; c++) H[j][c] += q * (1 - q) * x[j] * x[c]; }
      });
      solve(H, g).forEach(function (d, j) { w[j] -= d; });
    }
    return w;
  }
  function solve(A, b) {   // Gaussian elimination with partial pivoting, for the small Newton system
    var n = b.length, M = A.map(function (r, i) { return r.concat([b[i]]); });
    for (var c = 0; c < n; c++) {
      var p = c;
      for (var r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      var t = M[c]; M[c] = M[p]; M[p] = t;
      for (r = 0; r < n; r++) if (r !== c) { var f = M[r][c] / M[c][c]; for (var k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map(function (r, i) { return r[n] / r[i]; });
  }
  function dot(x, w) { for (var s = 0, j = 0; j < x.length; j++) s += x[j] * w[j]; return s; }
  function sigmoid(z) { return 1 / (1 + Math.exp(-z)); }
  function auc(sc) {   // chance a random token-bearer scores above a random protocol without one
    var pos = sc.filter(function (q) { return q[1]; }), neg = sc.filter(function (q) { return !q[1]; }), c = 0;
    pos.forEach(function (a) { neg.forEach(function (b) { c += a[0] > b[0] ? 1 : a[0] === b[0] ? 0.5 : 0; }); });
    return c / pos.length / neg.length;
  }
  function oddsTest(pool, asOf) {   // AUC held out: 5 folds, and walk-forward on the newest third
    var old = pool.filter(function (p) { return p.listed_at; }).sort(function (a, b) { return a.listed_at < b.listed_at ? -1 : 1; }), cut = Math.floor(old.length * 2 / 3);
    return [['TVL only', 2], ['+ years tracked', 4], ['+ 7d change (used)', 5]].map(function (t) {
      var cv = [];
      for (var f = 0; f < 5; f++) {
        var w = fitOdds(pool.filter(function (p, i) { return i % 5 !== f; }), asOf, t[1]);
        pool.forEach(function (p, i) { if (i % 5 === f) cv.push([dot(oddsX(p, asOf, t[1]), w), hasToken(p)]); });
      }
      var ww = fitOdds(old.slice(0, cut), asOf, t[1]);
      return { label: t[0], cv: auc(cv), wf: auc(old.slice(cut).map(function (p) { return [dot(oddsX(p, asOf, t[1]), ww), hasToken(p)]; })) };
    });
  }

  /* Rank range: refit the comps on 200 bootstrap resamples (seeded, so every run agrees) and rank the
   * board each time; a row's range is its 10th to 90th percentile rank. */
  function rankRanges(snap, rows, raw) {
    var comps = snap.protocols.filter(function (p) { return compExclusion(p) === null; }), seed = 7, ranks = rows.map(function () { return []; });
    function rnd() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
    for (var b = 0; b < 200; b++) {
      var ct = compsTable(comps.map(function () { return comps[Math.floor(rnd() * comps.length)]; }));
      var v = raw.map(function (p) { return impliedValue(p, snap.as_of, ct).implied; });
      v.map(function (x, i) { return i; }).sort(function (a, c) { return v[c] - v[a]; }).forEach(function (i, k) { ranks[i].push(k + 1); });
    }
    rows.forEach(function (r, i) { var s = ranks[i].sort(function (a, c) { return a - c; }); r.rank_lo = s[20]; r.rank_hi = s[179]; });
  }

  /* The whole radar: candidates ranked by implied value, trading comps and the set-aside list. */
  function buildRadar(snap) {
    var comps = compsTable(snap.protocols);
    var watch = {};
    snap.watchlist.forEach(function (s) { watch[s] = true; });
    var rows = [], live = [], aside = [], raw = [];
    var pool = snap.protocols.filter(isApp), w = fitOdds(pool, snap.as_of);
    snap.protocols.forEach(function (p) {
      var why = watch[p.slug] ? null : screen(p);
      var base = { slug: p.slug, name: p.name, category: p.category, sector: sectorOf(p), chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, listed_at: p.listed_at };
      if (why === null) {
        var v = impliedValue(p, snap.as_of, comps);
        base.watchlist = !!watch[p.slug];
        base.tier = base.watchlist ? 'watchlist' : (p.tvl_usd >= snap.floor_usd ? 'above floor' : 'early');
        base.value = v;
        base.implied_value_usd = v.implied;
        base.odds = sigmoid(dot(oddsX(p, snap.as_of), w));
        rows.push(base); raw.push(p);
      } else if (p.mcap_usd) {
        base.mcap_usd = p.mcap_usd; base.symbol = p.symbol; base.ratio = p.mcap_usd / p.tvl_usd; base.comp = compExclusion(p);
        live.push(base);
      } else {
        base.reason = why; base.symbol = p.symbol;
        aside.push(base);
      }
    });
    rankRanges(snap, rows, raw);
    rows.sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1); });
    rows.forEach(function (r, i) { r.rank = i + 1; });
    live.sort(function (a, b) { return b.mcap_usd - a.mcap_usd; });
    aside.sort(function (a, b) { return b.tvl_usd - a.tvl_usd; });
    return { as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, model: MODEL, comps: comps, test: heldOut(snap), odds: { n: pool.length, tokens: pool.filter(hasToken).length, w: w, test: oddsTest(pool, snap.as_of) }, rows: rows, live: live, aside: aside };
  }

  root.RadarModel = { MODEL: MODEL, SECTORS: SECTORS, sectorOf: sectorOf, screen: screen, compExclusion: compExclusion, compsTable: compsTable, impliedValue: impliedValue, heldOut: heldOut, buildRadar: buildRadar, daysBetween: daysBetween };
})(typeof globalThis !== 'undefined' ? globalThis : this);
