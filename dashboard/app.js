/* Launch Radar page: recomputes the board from the snapshot with model.js and farm.js, checks it
 * against board.json's digest and draws every view. State lives in the URL hash. No network. */
(function () {
  'use strict';
  var M = window.RadarModel, F = window.RadarFarm, S = window.SNAPSHOT;
  var app = document.getElementById('app');
  if (!S || !M || !F) { app.innerHTML = '<p class="empty">data.js is missing: run main.ts to write it beside dashboard/.</p>'; return; }
  var R = M.buildRadar(S);
  R.rows.forEach(function (r) { r.plan = F.farmPlan(r); });
  var bySlug = {};
  R.rows.forEach(function (r) { bySlug[r.slug] = r; });
  var COLORS = { 'Vaults & curation': '#3ddc97', 'Lending & credit': '#6cb6ff', 'Stablecoins & basis': '#ffd166', 'Trading venues': '#ff8fa3', 'Real-world assets': '#b49cff', 'Restaking & BTC': '#ff9f45', 'Chains & infra': '#4dd4e6', Other: '#8a97a3' };
  var SECTOR_NAMES = Object.keys(COLORS);
  /* formatting */
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function money(v) {
    if (v === null || v === undefined) return '–';
    var a = Math.abs(v);
    return a >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? '$' + (v / 1e6).toFixed(1) + 'M' : a >= 1e3 ? '$' + (v / 1e3).toFixed(0) + 'K' : '$' + Math.round(v);
  }
  function pct(v) { return v === null ? '<span class="flat">n/a</span>' : '<span class="' + (v > 0.05 ? 'up' : v < -0.05 ? 'down' : 'flat') + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>'; }
  function age(d) { return d === null ? 'unknown' : d >= 365 ? (d / 365).toFixed(1) + ' yr' : d + ' d'; }
  function sect(s) { return '<span class="sect"><i style="background:' + COLORS[s] + '"></i>' + esc(s) + '</span>'; }
  function tierTag(r) { return r.watchlist ? '<span class="tag watchlist">WATCHLIST</span>' : r.tier === 'early' ? '<span class="tag early">EARLY</span>' : '<span class="tag above">OFF-LIST</span>'; }
  /* proof that the page is board.json */
  var sum = R.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
  /* FNV-1a over "slug:value" lines: main.ts writes the same digest of board.json into data.js. */
  function digest(rows) {
    var h = 0x811c9dc5, s = rows.map(function (r) { return r.slug + ':' + r.implied_value_usd; }).join('\n');
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  var hash = digest(R.rows);
  var C = window.BOARD_CHECK, ok = C && C.rows === R.rows.length && C.sum === sum && C.top === R.rows[0].slug && C.hash === hash;
  /* The ledger: every snapshot protocol in exactly one group, with the reason it is or is not ranked. */
  var LEDGER = [
    ['Ranked: on the watchlist', '#3ddc97', function (x) { return x.rank && x.watchlist; }],
    ['Ranked: above the floor, off the list', '#6cb6ff', function (x) { return x.rank && x.tier === 'above floor'; }],
    ['Ranked: early, below the floor', '#b49cff', function (x) { return x.rank && x.tier === 'early'; }],
    ['Token trades: priced comp', '#ffd166', function (x) { return x.mcap_usd && x.comp === null; }],
    ['Token trades: not a comp', '#c9a24a', function (x) { return x.mcap_usd && x.comp !== null; }],
    ['Token on record, no market cap', '#5b6b78', function (x) { return /^Token recorded/.test(x.reason); }],
    ['Out: bridge', '#ff8fa3', function (x) { return /^(Canonical )?Bridge:/.test(x.reason); }],
    ['Out: liquid staking or restaked', '#ff9f45', function (x) { return /^(Liquid|Restaked)/.test(x.reason); }],
    ['Out: exchange', '#ff6b6b', function (x) { return /^CEX:|exchange/.test(x.reason); }],
    ['Out: versioned or wrapped', '#8a97a3', function (x) { return /^(Versioned|Wrapped)/.test(x.reason); }],
  ];
  var everyone = R.rows.concat(R.live, R.aside);
  LEDGER.forEach(function (g) { g.n = everyone.filter(g[2]).length; });
  var ledgerTotal = LEDGER.reduce(function (s, g) { return s + g.n; }, 0);
  var watchSet = {};
  R.rows.forEach(function (r) { if (r.watchlist) watchSet[r.slug] = 1; });
  var CHECKS = [
    [ok, 'page = board.json: ' + R.rows.length + '/' + (C ? C.rows : 0) + ' rows recomputed'],
    [C && C.sum === sum, 'totals equal ' + money(sum)],
    [C && C.hash === hash, 'checksum ' + hash + ' = board.json'],
    [R.rows.every(function (r, i) { return r.rank === i + 1 && (!i || r.implied_value_usd <= R.rows[i - 1].implied_value_usd); }), 'ranks 1-' + R.rows.length + ' in order, values never rise'],
    [S.watchlist.every(function (w) { return watchSet[w]; }), 'watchlist ' + Object.keys(watchSet).length + '/' + S.watchlist.length],
    [ledgerTotal === S.protocols.length, 'ledger ' + ledgerTotal + '/' + S.protocols.length + ' protocols'],
    [R.rows.every(function (r) { return r.plan.steps.length >= 3; }), 'every row has costed, timed steps'],
  ];
  var proof = document.getElementById('proof');
  proof.textContent = ok ? '✓ page recomputed ' + R.rows.length + ' rows = board.json' : '✗ page and board.json differ';
  if (!ok) proof.className = 'proof bad';
  document.getElementById('meta').textContent = 'DefiLlama snapshot ' + S.as_of + ' · ' + S.protocols.length + ' protocols ≥ $5M TVL · model ' + M.MODEL.version;
  /* state in the hash */
  var DEFAULT = { tab: 'all', q: '', sector: '', chain: '', rising: '', min: '', sort: 'rank', dir: 'asc' };
  function parse() {
    var h = location.hash.replace(/^#\/?/, ''), m = h.match(/^p\/([^?]+)/);
    if (m) return { view: 'detail', slug: decodeURIComponent(m[1]) };
    var st = Object.assign({ view: 'board' }, DEFAULT), qs = h.split('?')[1];
    if (qs) qs.split('&').forEach(function (kv) { var p = kv.split('='); if (p[0] in DEFAULT) st[p[0]] = decodeURIComponent(p[1] || ''); });
    return st;
  }
  function link(st) {
    var parts = Object.keys(DEFAULT).filter(function (k) { return st[k] !== DEFAULT[k]; }).map(function (k) { return k + '=' + encodeURIComponent(st[k]); });
    return '#/board' + (parts.length ? '?' + parts.join('&') : '');
  }
  var state = parse();
  function go(patch) { Object.assign(state, patch); history.replaceState(null, '', link(state)); renderBoard(); }
  /* the board */
  var TABS = [
    { id: 'all', label: 'All pre-token', rows: function () { return R.rows; } },
    { id: 'watchlist', label: 'Watchlist', rows: function () { return R.rows.filter(function (r) { return r.watchlist; }); } },
    { id: 'early', label: 'Beyond watchlist', rows: function () { return R.rows.filter(function (r) { return !r.watchlist; }); } },
    { id: 'live', label: 'Trading tokens', rows: function () { return R.live; } },
    { id: 'aside', label: 'Set aside', rows: function () { return R.aside; } },
  ];
  var COLS = {
    pre: [['rank', '#', 'n'], ['name', 'Protocol'], ['tvl_usd', 'TVL', 'n'], ['change_7d', '7d', 'n'], ['age', 'No token for', 'n'], ['mult', '× TVL', 'n'], ['implied_value_usd', 'Implied value', 'n'], ['drop', 'Farm kicker', 'n']],
    live: [['name', 'Protocol'], ['sector', 'Sector'], ['tvl_usd', 'TVL', 'n'], ['change_7d', '7d', 'n'], ['mcap_usd', 'Market cap', 'n'], ['ratio', 'Mcap / TVL', 'n'], ['comp', 'Sets the multiple']],
    aside: [['name', 'Protocol'], ['category', 'Category'], ['tvl_usd', 'TVL', 'n'], ['change_7d', '7d', 'n'], ['reason', 'Why it is not ranked']],
  };
  function sortKey(r, k) {
    switch (k) {
      case 'age': return r.value ? (r.value.age_days === null ? -1 : r.value.age_days) : 0;
      case 'mult': return r.value.multiple * r.value.momentum * r.value.runway;
      case 'drop': return r.plan.apr;
      case 'change_7d': return r.change_7d === null ? -1e9 : r.change_7d;
      default: return r[k] === null || r[k] === undefined ? '' : r[k];
    }
  }
  function filtered(tab) {
    var rows = tab.rows(), q = state.q.toLowerCase(), min = +state.min || 0;
    rows = rows.filter(function (r) {
      if (q && (r.name + ' ' + r.category + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) < 0) return false;
      if (state.sector && r.sector !== state.sector) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.rising && !(r.change_7d > 0)) return false;
      return r.tvl_usd >= min;
    });
    var k = state.sort, d = state.dir === 'asc' ? 1 : -1;
    if (k === 'rank' && !rows.length || (k === 'rank' && !rows[0].rank)) k = 'tvl_usd', d = -1;
    return rows.slice().sort(function (a, b) {
      var x = sortKey(a, k), y = sortKey(b, k);
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * d || b.tvl_usd - a.tvl_usd;
    });
  }
  function cells(r, kind, maxV) {
    if (kind === 'live') return '<td><div class="pname">' + esc(r.name) + (r.symbol ? ' <span class="tag above">' + esc(r.symbol) + '</span>' : '') + '</div><div class="psub">' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + '</div></td><td>' + sect(r.sector) + '</td><td class="n">' + money(r.tvl_usd) + '</td><td class="n">' + pct(r.change_7d) + '</td><td class="n">' + money(r.mcap_usd) + '</td><td class="n">' + r.ratio.toFixed(2) + '×</td><td class="psub">' + (r.comp === null ? '<span class="up">✓ ' + esc(r.sector) + ' comp</span>' : 'no: ' + esc(r.comp)) + '</td>';
    if (kind === 'aside') return '<td><div class="pname">' + esc(r.name) + '</div><div class="psub">' + esc(r.chains.slice(0, 3).join(', ')) + '</div></td><td class="sect">' + esc(r.category || '–') + '</td><td class="n">' + money(r.tvl_usd) + '</td><td class="n">' + pct(r.change_7d) + '</td><td class="psub">' + esc(r.reason) + '</td>';
    var v = r.value, w = function (x) { return Math.max(1.5, 100 * Math.sqrt(x / maxV)); };
    return '<td class="rank' + (r.rank <= 10 ? ' top' : '') + '">' + r.rank + '</td>' +
      '<td><div class="pname">' + esc(r.name) + tierTag(r) + '</div><div class="psub"><i class="sd" style="background:' + COLORS[r.sector] + '"></i>' + esc(r.category) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
      '<td class="n">' + money(r.tvl_usd) + '</td><td class="n">' + pct(r.change_7d) + '</td><td class="n">' + age(v.age_days) + '</td>' +
      '<td class="n" title="sector ' + v.multiple.toFixed(3) + ' × momentum ' + v.momentum.toFixed(2) + ' × runway ' + v.runway.toFixed(2) + '">' + (v.multiple * v.momentum * v.runway).toFixed(3) + '×</td>' +
      '<td class="n"><div class="vbar"><div class="track"><span class="band" style="left:' + w(v.low) + '%;width:' + (Math.min(100, w(v.high)) - w(v.low)) + '%"></span><span class="fill" style="width:' + w(v.implied) + '%"></span></div><b>' + money(v.implied) + '<small>' + money(v.low) + '–' + money(v.high) + '</small></b></div></td>' +
      '<td class="n farmcell"><b>+' + (r.plan.apr * 100).toFixed(1) + '%</b> APR<br>' + F.short(r.plan.ticket) + ' → ' + F.usd(r.plan.drop) + '</td>';
  }
  function renderBoard() {
    var tab = TABS.filter(function (t) { return t.id === state.tab; })[0] || TABS[0];
    var kind = tab.id === 'live' ? 'live' : tab.id === 'aside' ? 'aside' : 'pre';
    var rows = filtered(tab), maxV = R.rows[0].implied_value_usd;
    var chains = {};
    tab.rows().forEach(function (r) { r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; }); });
    var chainOpts = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a]; }).slice(0, 30);
    var act = [];
    if (state.q) act.push('search "' + state.q + '"');
    if (state.sector) act.push('sector: ' + state.sector);
    if (state.chain) act.push('chain: ' + state.chain);
    if (state.rising) act.push('TVL rising 7d');
    if (state.min) act.push('TVL ≥ ' + money(+state.min));
    var total = R.rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var shownV = kind === 'pre' ? rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0) : 0;
    var cols = COLS[kind];
    app.innerHTML =
      '<section class="kpis">' +
      '<div class="kpi"><b>' + S.watchlist.length + '<i> / ' + S.watchlist.length + '</i></b><span>watchlist protocols ranked</span></div>' +
      '<div class="kpi"><b>' + R.rows.length + '</b><span>pre-token protocols scored</span></div>' +
      '<div class="kpi"><b>' + money(total) + '</b><span>combined implied value</span></div>' +
      '<div class="kpi"><b>' + R.comps.market.median.toFixed(2) + '×</b><span>median mcap / TVL of ' + R.comps.market.n + ' trading comps</span></div>' +
      '<div class="kpi"><b>' + R.aside.length + '</b><span>set aside: token or derivative</span></div>' +
      '</section>' + ledgerCard() + '<div class="layout"><section class="card">' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) { return '<button class="tab" role="tab" data-tab="' + t.id + '" aria-selected="' + (t.id === tab.id) + '">' + t.label + '<em>' + t.rows().length + '</em></button>'; }).join('') + '</div>' +
      '<div class="filters"><input type="search" id="q" placeholder="Search name, category, chain" value="' + esc(state.q) + '">' +
      '<select id="sector"><option value="">All sectors</option>' + SECTOR_NAMES.map(function (s) { return '<option' + (s === state.sector ? ' selected' : '') + '>' + esc(s) + '</option>'; }).join('') + '</select>' +
      '<select id="chain"><option value="">All chains</option>' + chainOpts.map(function (c) { return '<option' + (c === state.chain ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<select id="min"><option value="">Any TVL</option>' + [10e6, 25e6, 50e6, 100e6, 250e6].map(function (m) { return '<option value="' + m + '"' + (+state.min === m ? ' selected' : '') + '>TVL ≥ ' + money(m) + '</option>'; }).join('') + '</select>' +
      '<button class="chip" id="rising" aria-pressed="' + !!state.rising + '">↗ TVL rising 7d</button>' +
      (act.length ? '<button class="clear" id="clear">Clear filters</button>' : '') +
      '<button class="chip" id="csv">CSV</button><button class="chip" id="json">JSON</button>' +
      '<span class="count">' + rows.length + ' of ' + tab.rows().length + (kind === 'pre' ? ' · ' + money(shownV) : '') + '</span></div>' +
      (act.length ? '<div class="active-filters">' + act.map(function (a) { return '<span>' + esc(a) + '</span>'; }).join('') + '</div>' : '') +
      '<div class="scroll"><table><thead><tr>' + cols.map(function (c) { return '<th class="' + (c[2] || '') + '"' + (state.sort === c[0] ? ' aria-sort="' + (state.dir === 'asc' ? 'ascending' : 'descending') + '"' : '') + '><button data-sort="' + c[0] + '">' + c[1] + '</button></th>'; }).join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) { return '<tr data-slug="' + esc(r.slug) + '">' + cells(r, kind, maxV) + '</tr>'; }).join('') : '<tr><td colspan="9" class="empty">No protocol matches these filters.</td></tr>') +
      '</tbody></table></div></section><aside class="side">' + compsCard() + testCard() + limitsCard() + radarCard(kind === 'pre' ? rows : []) + '</aside></div>';
    wireBoard(tab);
  }
  function wireBoard(tab) {
    app.querySelectorAll('.tab').forEach(function (b) { b.onclick = function () { go({ tab: b.dataset.tab, sort: b.dataset.tab === 'live' ? 'mcap_usd' : b.dataset.tab === 'aside' ? 'tvl_usd' : 'rank', dir: b.dataset.tab === 'live' || b.dataset.tab === 'aside' ? 'desc' : 'asc' }); }; });
    app.querySelectorAll('th button').forEach(function (b) {
      b.onclick = function () { var k = b.dataset.sort; go({ sort: k, dir: state.sort === k ? (state.dir === 'asc' ? 'desc' : 'asc') : (k === 'rank' || k === 'name' ? 'asc' : 'desc') }); };
    });
    var q = document.getElementById('q');
    q.oninput = function () { go({ q: q.value }); var n = document.getElementById('q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
    ['sector', 'chain', 'min'].forEach(function (id) { var el = document.getElementById(id); el.onchange = function () { var p = {}; p[id] = el.value; go(p); }; });
    document.getElementById('rising').onclick = function () { go({ rising: state.rising ? '' : '1' }); };
    document.getElementById('csv').onclick = function () { exportRows(filtered(tab), 'csv'); };
    document.getElementById('json').onclick = function () { exportRows(filtered(tab), 'json'); };
    var cl = document.getElementById('clear');
    if (cl) cl.onclick = function () { go({ q: '', sector: '', chain: '', rising: '', min: '' }); };
    app.querySelectorAll('tbody tr[data-slug], .radar .dot').forEach(function (el) {
      el.onclick = function () { if (bySlug[el.dataset.slug]) location.hash = '#/p/' + encodeURIComponent(el.dataset.slug); };
    });
  }
  /* What the model assumes and what it does not claim, stated where the reader decides. */
  function limitsCard() {
    var m = M.MODEL;
    return '<section class="card"><header><h2>Assumptions &amp; limits</h2></header><ul class="limits">' +
      '<li><b>Fitted from data:</b> the sector multiples and the size curve (b = ' + R.comps.size.b.toFixed(2) + '), from ' + R.comps.market.n + ' trading comps in this snapshot, shrunk by k = ' + m.shrink_k + '.</li>' +
      '<li><b>Set by hand, tested:</b> momentum weight ' + m.growth_weight + ', 7d capped at ' + m.growth_floor + '%/+' + m.growth_cap + '%; it must beat no momentum held out (below).</li>' +
      '<li><b>Set by hand, untested:</b> runway ' + m.runway_floor + '–' + (m.runway_floor + m.runway_range).toFixed(2) + ' over ' + m.runway_days + ' days. Comps already trade, so no data can test it.</li>' +
      '<li><b>Farm assumption:</b> ' + F.FARM.community_share * 100 + '% of implied value to users, pro rata to TVL over a ' + F.FARM.season_days + '-day season; gas from a per-chain table.</li>' +
      '<li><b>Not claimed:</b> whether or when a token launches. Implied value is what a token would be worth if the record stayed as it is.</li></ul></section>';
  }
  /* Where all the snapshot's protocols went, and the page's checks against board.json. */
  function ledgerCard() {
    var n = S.protocols.length;
    return '<section class="card ledger"><header><h2>Protocol ledger</h2><small>' + n + ' protocols = ' + R.rows.length + ' ranked + ' + R.live.length + ' trading + ' + R.aside.length + ' set aside</small></header><div class="pad">' +
      '<div class="lbar">' + LEDGER.map(function (g) { return '<i style="flex:' + g.n + ';background:' + g[1] + '" title="' + esc(g[0]) + ': ' + g.n + '"></i>'; }).join('') + '</div>' +
      '<ul class="lkey">' + LEDGER.map(function (g) { return '<li><i style="background:' + g[1] + '"></i>' + esc(g[0]) + '<b>' + g.n + '</b></li>'; }).join('') + '</ul>' +
      '<div class="checks">' + CHECKS.map(function (c) { return '<span class="' + (c[0] ? 'ok' : 'bad') + '">' + (c[0] ? '✓ ' : '✗ ') + esc(c[1]) + '</span>'; }).join('') + '</div></div></section>';
  }
  /* Download the rows the filters show, as CSV or JSON. No network: a Blob and a link. */
  function exportRows(rows, kind) {
    var keys = ['rank', 'slug', 'name', 'category', 'sector', 'tvl_usd', 'change_7d', 'listed_at', 'implied_value_usd', 'mcap_usd', 'reason'];
    var flat = rows.map(function (r) { var o = {}; keys.forEach(function (k) { if (r[k] !== undefined) o[k] = r[k]; }); if (r.plan) { o.verdict_ticket = r.plan.ticket; o.expected_drop = +r.plan.drop.toFixed(2); o.cost = +r.plan.cost.toFixed(2); } return o; });
    var text = kind === 'json' ? JSON.stringify(flat, null, 1) : [keys.concat(['verdict_ticket', 'expected_drop', 'cost']).join(',')].concat(flat.map(function (o) {
      return keys.concat(['verdict_ticket', 'expected_drop', 'cost']).map(function (k) { var v = o[k] === undefined || o[k] === null ? '' : String(o[k]); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',');
    })).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: kind === 'json' ? 'application/json' : 'text/csv' }));
    a.download = 'launch-radar-' + S.as_of + '.' + kind;
    a.click();
  }
  /* The polar radar: one wedge per sector, the most valuable protocols nearest the centre. */
  function radarCard(shown) {
    var c = 160, Rr = 138, lo = Math.log10(R.rows[R.rows.length - 1].implied_value_usd), hi = Math.log10(R.rows[0].implied_value_usd);
    var on = {};
    shown.forEach(function (r) { on[r.slug] = true; });
    var wedge = 2 * Math.PI / SECTOR_NAMES.length, svg = '';
    [1e9, 1e8, 1e7, 1e6].forEach(function (v) {
      var rr = 16 + (Rr - 16) * (hi - Math.log10(v)) / (hi - lo);
      if (rr > 16 && rr <= Rr) svg += '<circle class="ring" cx="160" cy="160" r="' + rr.toFixed(1) + '"/><text class="ringlabel" x="' + (c + 3) + '" y="' + (c - rr - 2).toFixed(1) + '">' + money(v) + '</text>';
    });
    SECTOR_NAMES.forEach(function (s, i) {
      var a = i * wedge - Math.PI / 2;
      svg += '<line class="spoke" x1="160" y1="160" x2="' + (c + Rr * Math.cos(a)).toFixed(1) + '" y2="' + (c + Rr * Math.sin(a)).toFixed(1) + '"/>';
      var m = a + wedge / 2, lx = c + (Rr + 10) * Math.cos(m), ly = c + (Rr + 10) * Math.sin(m);
      svg += '<text class="seclabel" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" text-anchor="' + (Math.cos(m) > 0.2 ? 'start' : Math.cos(m) < -0.2 ? 'end' : 'middle') + '">' + esc(s.split(' ')[0]) + '</text>';
    });
    svg += '<path class="sweep" d="M160 160 L160 22 A138 138 0 0 1 257.6 62.4 Z" fill="url(#sw)"/>';
    R.rows.slice().reverse().forEach(function (r) {
      var i = SECTOR_NAMES.indexOf(r.sector), h = 0;
      for (var k = 0; k < r.slug.length; k++) h = (h * 31 + r.slug.charCodeAt(k)) % 997;
      var a = i * wedge - Math.PI / 2 + wedge * (0.12 + 0.76 * h / 997);
      var rr = 16 + (Rr - 16) * (hi - Math.log10(r.implied_value_usd)) / (hi - lo);
      svg += '<circle class="dot' + (on[r.slug] ? '' : ' dim') + '" data-slug="' + esc(r.slug) + '" cx="' + (c + rr * Math.cos(a)).toFixed(1) + '" cy="' + (c + rr * Math.sin(a)).toFixed(1) + '" r="' + (2.6 + 7 * Math.sqrt(r.implied_value_usd / R.rows[0].implied_value_usd)).toFixed(1) + '" fill="' + COLORS[r.sector] + '"><title>#' + r.rank + ' ' + esc(r.name) + ': ' + money(r.implied_value_usd) + '</title></circle>';
    });
    return '<section class="card radar"><header><h2>Radar</h2><small>centre = highest implied value</small></header>' +
      '<svg viewBox="-70 -4 460 330" role="img" aria-label="Pre-token protocols by sector and implied value"><defs><linearGradient id="sw" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#3ddc97" stop-opacity="0"/><stop offset="1" stop-color="#3ddc97" stop-opacity=".22"/></linearGradient></defs>' + svg + '</svg>' +
      '<div class="legend">' + SECTOR_NAMES.map(function (s) { return '<span><i style="background:' + COLORS[s] + '"></i>' + esc(s) + '</span>'; }).join('') + '</div></section>';
  }
  /* Held-out test from heldOut(): each layer of the model must cut the miss on comps it never saw. */
  function testCard() {
    var t = R.test, best = t.rows[t.rows.length - 1];
    function x(v) { return '×' + v.toFixed(2); }
    return '<section class="card comps"><header><h2>Held-out test</h2><small>' + t.n + ' trading comps</small></header><table><thead><tr><th>Model</th><th class="n">5-fold</th><th class="n">Walk-fwd</th></tr></thead><tbody>' +
      t.rows.map(function (r) { return '<tr' + (r === best ? ' class="hl"' : '') + '><td>' + esc(r.label) + '</td><td class="n">' + (r === best ? '<b>' + x(r.cv.miss) + '</b>' : x(r.cv.miss)) + '</td><td class="n">' + x(r.wf.miss) + '</td></tr>'; }).join('') +
      '</tbody></table><p class="note">Median miss on the market cap of comps the fit never saw. Walk-forward predicts the ' + t.wf_n + ' listed since ' + t.wf_from + ' from older ones. The band holds ' + Math.round(best.cv.band * 100) + '% of them (aim: 50%).</p></section>';
  }
  /* The comps: what trading tokens are worth per dollar of TVL, sector by sector. */
  function compsCard() {
    var rows = SECTOR_NAMES.map(function (s) { return R.comps.sectors[s]; });
    return '<section class="card comps"><header><h2>Sector multiples</h2><small>mcap / TVL</small></header><table><thead><tr><th>Sector</th><th class="n">Comps</th><th class="n">Raw</th><th class="n">Used</th></tr></thead><tbody>' +
      rows.map(function (t) { return '<tr><td>' + sect(t.sector) + '</td><td class="n">' + t.n + '</td><td class="n">' + (t.raw_median ? t.raw_median.toFixed(2) + '×' : '–') + '</td><td class="n"><b>' + t.multiple.toFixed(2) + '×</b></td></tr>'; }).join('') +
      '</tbody></table><p class="note">Raw is the median among this snapshot\'s ' + R.comps.market.n + ' protocols whose token trades. Used is at the median comp\'s TVL (' + money(R.comps.size.ref_tvl) + '), shrunk toward the market as if ' + M.MODEL.shrink_k + ' market comps joined each sector; it scales by (TVL / ' + money(R.comps.size.ref_tvl) + ')^' + R.comps.size.b.toFixed(2) + '.</p></section>';
  }
  /* the detail view */
  function renderDetail(slug) {
    var r = bySlug[slug];
    if (!r) { app.innerHTML = '<a class="back" href="#/board">← Board</a><p class="empty">' + esc(slug) + ' is not on the pre-token board.</p>'; return; }
    var v = r.value, p = r.plan, cs = R.comps.sectors[r.sector], prev = R.rows[r.rank - 2], next = R.rows[r.rank];
    var steps = [
      ['TVL', r.tvl_usd, money(r.tvl_usd), 'DefiLlama, ' + S.as_of],
      ['× sector multiple', r.tvl_usd * v.multiple, v.multiple.toFixed(3) + '×', cs.n + ' ' + r.sector.toLowerCase() + ' comps, size ×' + v.size.toFixed(2)],
      ['× momentum', r.tvl_usd * v.multiple * v.momentum, v.momentum.toFixed(3) + '×', '7d TVL ' + (r.change_7d === null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') + (r.change_7d !== null && r.change_7d !== v.growth ? ', capped ' + v.growth + '%' : '')],
      ['× runway', v.implied, v.runway.toFixed(3) + '×', v.age_days === null ? 'listing day unknown' : age(v.age_days) + ' tracked with no token'],
    ];
    var top = Math.max(r.tvl_usd, v.high);
    var peers = cs.comps.slice().sort(function (a, b) { return Math.abs(Math.log(a.tvl_usd / r.tvl_usd)) - Math.abs(Math.log(b.tvl_usd / r.tvl_usd)); }).slice(0, 6);
    var pmax = Math.max.apply(null, peers.map(function (c) { return c.ratio; }).concat([v.multiple * 1.2]));
    /* What if its record changed: the same impliedValue() on an edited copy of its snapshot entry. */
    var raw = S.protocols.filter(function (q) { return q.slug === r.slug; })[0], g = r.change_7d || 0;
    var later = new Date(Date.parse(S.as_of) + 365 * 864e5).toISOString().slice(0, 10);
    var whatIf = [
      ['TVL halves', { tvl_usd: Math.round(r.tvl_usd / 2) }], ['TVL doubles', { tvl_usd: r.tvl_usd * 2 }],
      ['7-day change 20 pts lower', { change_7d: g - 20 }], ['7-day change 20 pts higher', { change_7d: g + 20 }],
      ['One more year with no token', null],
    ].map(function (w) {
      var val = M.impliedValue(Object.assign({}, raw, w[1] || {}), w[1] ? S.as_of : later, R.comps).implied;
      return [w[0], val, 1 + R.rows.filter(function (o) { return o.slug !== r.slug && o.implied_value_usd > val; }).length];
    });
    /* Farm sensitivity: drop share x ticket, net of the plan's fees. */
    var shares = [0.05, 0.075, 0.1], tickets = [1000, 5000, 25000];
    function netAt(sh, t) { return r.implied_value_usd * sh * (t / r.tvl_usd) * Math.min(1, p.hold / F.FARM.season_days) - p.cost; }
    app.innerHTML =
      '<a class="back" href="' + link(Object.assign({}, DEFAULT, { tab: r.watchlist ? 'watchlist' : 'early' })) + '">← Board</a>' +
      '<div class="dhead"><div><div class="eyebrow">RANK ' + r.rank + ' OF ' + R.rows.length + ' · ' + esc(r.tier.toUpperCase()) + ' · NO TOKEN ON RECORD</div><h1>' + esc(r.name) + '</h1>' +
      '<div class="chains">' + sect(r.sector) + ' · ' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + '</div></div>' +
      '<nav>' + (prev ? '<a href="#/p/' + encodeURIComponent(prev.slug) + '">← #' + prev.rank + ' ' + esc(prev.name) + '</a>' : '') + (next ? '<a href="#/p/' + encodeURIComponent(next.slug) + '">#' + next.rank + ' ' + esc(next.name) + ' →</a>' : '') + '</nav></div>' +
      '<div class="dgrid"><div class="side">' +
      '<section class="card"><header><h2>Implied value</h2><small>model ' + M.MODEL.version + '</small></header><div class="pad"><div class="big">' + money(v.implied) + '</div>' +
      '<div class="bandline">band ' + money(v.low) + ' – ' + money(v.high) + ' (sector comps’ quartiles) · ' + (v.implied / r.tvl_usd).toFixed(3) + '× TVL</div>' +
      '<div class="wf">' + steps.map(function (s, i) { return '<div class="r' + (i === 3 ? ' total' : '') + '"><span>' + s[0] + '<small>' + esc(s[3]) + '</small></span><div class="bar"><i style="width:' + Math.max(0.6, 100 * Math.sqrt(s[1] / top)).toFixed(1) + '%"></i></div><b>' + s[2] + (i ? ' = ' + money(s[1]) : '') + '</b></div>'; }).join('') + '</div>' +
      '<div class="formula">implied = <b>TVL</b> × <b>multiple</b> × <b>momentum</b> × <b>runway</b><br>= ' + money(r.tvl_usd) + ' × ' + v.multiple.toFixed(3) + ' × ' + v.momentum.toFixed(3) + ' × ' + v.runway.toFixed(3) + ' = <b>$' + v.implied.toLocaleString('en-US') + '</b><br>multiple = ' + cs.multiple.toFixed(3) + ' × (TVL / ' + money(R.comps.size.ref_tvl) + ')^' + R.comps.size.b.toFixed(2) + '<br>momentum = 1 + ' + M.MODEL.growth_weight + ' × clamp(7d, −25%, +40%) · runway = 0.75 + 0.45 × min(days, 900)/900</div></div></section>' +
      '<section class="card"><header><h2>Comparables</h2><small>' + esc(r.sector) + ' tokens nearest in TVL</small></header><div class="pad">' +
      (peers.length ? peers.map(function (c) { return '<div class="peer"><span>' + esc(c.name) + '<span class="psub"> ' + money(c.tvl_usd) + ' TVL</span></span><span class="num">' + c.ratio.toFixed(2) + '×</span><div class="bar"><i style="width:' + (100 * c.ratio / pmax).toFixed(1) + '%"></i><u style="left:' + (100 * v.multiple / pmax).toFixed(1) + '%"></u></div></div>'; }).join('') : '<p class="psub">No trading comps in this sector: the market median applies.</p>') +
      '<p class="note" style="padding:8px 0 0">Bars: each comp\'s market cap / TVL. Green tick: the ' + v.multiple.toFixed(2) + '× multiple applied here.</p></div></section>' +
      '<section class="card"><header><h2>If its record changed</h2><small>same model, one figure moved</small></header><table class="comps"><thead><tr><th>Scenario</th><th class="n">Implied value</th><th class="n">vs today</th><th class="n">Rank</th></tr></thead><tbody>' +
      whatIf.map(function (w) { var x = w[1] / v.implied; return '<tr><td>' + w[0] + '</td><td class="n">' + money(w[1]) + '</td><td class="n ' + (x > 1.001 ? 'up' : x < 0.999 ? 'down' : 'flat') + '">×' + x.toFixed(2) + '</td><td class="n">#' + w[2] + ' <span class="psub">(now #' + r.rank + ')</span></td></tr>'; }).join('') +
      '</tbody></table></section></div>' +
      '<section class="card"><header><h2>Farm plan</h2><small>on ' + esc(p.chain) + ' · gas ~' + F.usd(p.gas) + '/tx</small></header><div class="pad">' +
      '<div class="econ"><div><b>' + F.usd(p.ticket) + '</b><span>ticket</span></div><div><b>' + F.usd(p.cost) + '</b><span>all-in cost</span></div><div><b>' + F.dur(p.minutes) + '</b><span>hands-on, over ' + p.hold + ' d</span></div><div><b style="color:var(--amber)">' + F.usd(p.drop) + '</b><span>expected drop · +' + (p.apr * 100).toFixed(1) + '% APR</span></div></div>' +
      '<div class="calc"><label for="tk">Ticket</label><input id="tk" type="range" min="100" max="25000" step="50" value="' + p.ticket + '"><output id="tko"></output></div>' +
      '<ol class="steps">' + p.steps.map(function (s) { return '<li><div><p>' + esc(s.do) + '.</p><div class="cost">cost <b>' + F.usd(s.usd) + '</b>' + (s.note ? ' (' + esc(s.note) + ')' : '') + ' · time <b>' + (s.wait ? s.wait + ' days, hands off' : F.dur(s.min)) + '</b></div></div></li>'; }).join('') + '</ol>' +
      '<h3 class="sub">Net after fees, by drop share and ticket (' + p.hold + '-day hold)</h3><table class="comps sens"><thead><tr><th>Drop to users</th>' + tickets.map(function (t) { return '<th class="n">' + F.usd(t) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      shares.map(function (sh) { return '<tr><td>' + (sh * 100) + '%</td>' + tickets.map(function (t) { var n = netAt(sh, t); return '<td class="n ' + (n > 0 ? 'up' : 'down') + '">' + F.usd(n) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>' +
      '<p class="note" style="padding:10px 0 0">Expected drop = implied value × ' + F.FARM.community_share * 100 + '% to users × your share of TVL × the hold\'s part of a ' + F.FARM.season_days + '-day season. A model, not a promise: no token may ever launch.</p></div></section></div>';
    var tk = document.getElementById('tk'), out = document.getElementById('tko');
    function calc() {
      var t = +tk.value, d = r.implied_value_usd * F.FARM.community_share * (t / r.tvl_usd) * Math.min(1, p.hold / F.FARM.season_days);
      out.textContent = F.usd(t) + ' → ' + F.usd(d);
    }
    tk.oninput = calc; calc();
    window.scrollTo(0, 0);
  }
  function route() {
    var st = parse();
    if (st.view === 'detail') renderDetail(st.slug);
    else { state = st; renderBoard(); }
  }
  window.addEventListener('hashchange', route);
  route();
})();
