// node --test tests/  (set RADAR_SNAPSHOT to the kit's input/snapshot.json)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';

const root = join(import.meta.dirname, '..');
const snapshotPath = process.env.RADAR_SNAPSHOT ?? join(root, '..', 'input', 'snapshot.json');
const snap = JSON.parse(readFileSync(snapshotPath, 'utf8'));

function load(): any {
  const ctx: any = {};
  createContext(ctx);
  for (const f of ['model.js', 'farm.js']) runInContext(readFileSync(join(root, 'dashboard', f), 'utf8'), ctx);
  return ctx;
}

test('the board covers the watchlist and ranks by implied value', () => {
  const { RadarModel } = load();
  const r = RadarModel.buildRadar(snap);
  const slugs = new Set(r.rows.map((x: any) => x.slug));
  for (const w of snap.watchlist) assert.ok(slugs.has(w), w);
  assert.ok(r.rows.length >= 100);
  r.rows.forEach((x: any, i: number) => {
    assert.equal(x.rank, i + 1);
    if (i) assert.ok(x.implied_value_usd <= r.rows[i - 1].implied_value_usd);
    assert.ok(x.value.low <= x.implied_value_usd && x.implied_value_usd <= x.value.high);
  });
});

test('no protocol whose token trades is ranked as pre-token', () => {
  const { RadarModel } = load();
  const r = RadarModel.buildRadar(snap);
  for (const x of r.rows) {
    const p = snap.protocols.find((q: any) => q.slug === x.slug);
    assert.equal(p.mcap_usd, null);
    assert.equal(p.symbol, null);
  }
});

test('the model moves the right way with growth and runway', () => {
  const { RadarModel } = load();
  const comps = RadarModel.compsTable(snap.protocols);
  const base = { slug: 'x', name: 'X', category: 'Lending', chains: ['Base'], tvl_usd: 1e8, change_7d: 0, mcap_usd: null, listed_at: '2025-11-14', gecko_id: null, symbol: null };
  const v = (p: object) => RadarModel.impliedValue({ ...base, ...p }, snap.as_of, comps).implied;
  assert.ok(v({ change_7d: 10 }) > v({}));
  assert.ok(v({ change_7d: -10 }) < v({}));
  assert.ok(v({ listed_at: '2024-11-14' }) > v({}));
  assert.equal(v({ change_7d: 4000 }), v({ change_7d: 40 }));
  assert.ok(v({ tvl_usd: 2e8 }) > v({}));
});

test('every farm plan is priced, timed and within the gate', () => {
  const { RadarModel, RadarFarm } = load();
  for (const r of RadarModel.buildRadar(snap).rows) {
    const plan = RadarFarm.farmPlan(r);
    assert.ok(plan.steps.length >= 3 && plan.steps.length <= 12);
    for (const s of plan.steps) {
      const t = RadarFarm.stepText(s);
      assert.ok(t.length >= 20 && t.length <= 600, t);
      assert.match(t, /Cost: \$[\d,.]+/);
      assert.match(t, /Time: /);
    }
    assert.ok(plan.ticket >= 250 && plan.drop > 0);
  }
});

test('main.ts writes the same bytes twice', () => {
  const run = () => {
    const out = mkdtempSync(join(tmpdir(), 'radar-'));
    execFileSync(process.execPath, [join(root, 'main.ts'), '--input', snapshotPath], { env: { ...process.env, MAKEFUN_OUTPUT_DIR: out } });
    return ['board.json', 'data.js', 'dossier.json'].map((f) => readFileSync(join(out, f), 'utf8'));
  };
  assert.deepEqual(run(), run());
});

test('each model layer cuts the held-out miss, in folds and walk-forward', () => {
  const { RadarModel } = load();
  const t = RadarModel.heldOut(snap);
  const by: any = Object.fromEntries(t.rows.map((r: any) => [r.id, r]));
  for (const k of ['cv', 'wf']) {
    assert.ok(by.size[k].miss < by.sector[k].miss && by.sector[k].miss <= by.market[k].miss, k);
    assert.ok(by.model[k].miss <= by.size[k].miss + 1e-9, k + ': momentum must not hurt');
  }
  assert.ok(by.model.cv.band > 0.3 && by.model.cv.band < 0.7);
});

test('peer odds beat TVL alone held out, and every rank sits in its bootstrap range', () => {
  const { RadarModel } = load();
  const r = RadarModel.buildRadar(snap);
  const [tvl, , used] = r.odds.test;
  assert.ok(used.cv > tvl.cv + 0.1 && used.cv > 0.7, `AUC ${used.cv}`);
  for (const x of r.rows) {
    assert.ok(x.odds > 0 && x.odds < 1);
    assert.ok(x.rank_lo <= x.rank_hi && x.rank_lo >= 1 && x.rank_hi <= r.rows.length, x.slug);
  }
});
