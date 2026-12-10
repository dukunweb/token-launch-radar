// Launch Radar: a token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot (/input/snapshot.json, or --input <file|dir>), runs the value
// model and the farm planner, writes /output/board.json and /output/data.js, copies dashboard/ and
// screenshots/ to /output, and writes /output/dossier.json with the vendored make.fun library.
//
// The model and the planner live in dashboard/model.js and dashboard/farm.js and run here through
// node:vm: the page loads the very same files, so the board on screen is board.json, number for number.
//
// Outside the grader: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(msg: string): never {
  process.stderr.write(`launch radar: ${msg}\n`);
  process.exit(1);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|dir>`);
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

interface Protocol {
  slug: string; name: string; category: string | null; chains: string[]; tvl_usd: number;
  change_7d: number | null; mcap_usd: number | null; listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: Protocol[]; watchlist: string[] }

const snap = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
if (!Array.isArray(snap.protocols) || !Array.isArray(snap.watchlist)) fail('the snapshot has no protocols or watchlist');

// Run the page's own model and planner.
const sandbox: Record<string, any> = {};
createContext(sandbox);
for (const file of ['model.js', 'farm.js']) runInContext(readFileSync(join(here, 'dashboard', file), 'utf8'), sandbox, { filename: file });
const { buildRadar } = sandbox.RadarModel;
const { farmPlan, stepText } = sandbox.RadarFarm;
const radar = buildRadar(snap);

const rows = radar.rows.map((r: any) => {
  const plan = farmPlan(r);
  return {
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    implied_value_usd: r.implied_value_usd,
    implied_low_usd: r.value.low,
    implied_high_usd: r.value.high,
    rank_range: [r.rank_lo, r.rank_hi],
    peer_odds: +r.odds.toFixed(4),
    token_status: 'pre-token',
    tier: r.tier,
    watchlist: r.watchlist,
    category: r.category,
    sector: r.sector,
    chains: r.chains,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    listed_at: r.listed_at,
    days_without_token: r.value.age_days,
    model: { sector_multiple: r.value.multiple, momentum: r.value.momentum, runway: r.value.runway },
    farm: { verdict: plan.verdict, chain: plan.chain, ticket_usd: plan.ticket, hold_days: plan.hold, cost_usd: +plan.cost.toFixed(2), work_minutes: plan.minutes, expected_drop_usd: +plan.drop.toFixed(2) },
    farm_steps: plan.steps.map((s: any) => stepText(s).trim()),
  };
});

// The gate's own checks, run before anything is written.
const known = new Set(snap.protocols.map((p) => p.slug));
const seen = new Set(rows.map((r: any) => r.slug));
if (rows.length < 100 || rows.length > 4000) fail(`${rows.length} rows; the gate takes 100 to 4,000`);
for (const w of snap.watchlist) if (!seen.has(w)) fail(`watchlist slug ${w} is not on the board`);
rows.forEach((r: any, i: number) => {
  if (!known.has(r.slug)) fail(`${r.slug} is not a snapshot protocol`);
  if (r.rank !== i + 1) fail(`rank ${r.rank} at position ${i + 1}`);
  if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd < 1) fail(`${r.slug}: implied value ${r.implied_value_usd}`);
  if (i && r.implied_value_usd > rows[i - 1].implied_value_usd) fail(`${r.slug}: value rises as rank ascends`);
  if (r.farm_steps.length < 3 || r.farm_steps.length > 12) fail(`${r.slug}: ${r.farm_steps.length} farm steps`);
  for (const s of r.farm_steps) if (s.length < 20 || s.length > 600) fail(`${r.slug}: a ${s.length}-character farm step`);
});
if (new Set(rows.map((r: any) => r.implied_value_usd)).size < 2) fail('every implied value is the same');

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ model: radar.model.version, as_of: snap.as_of, size_curve: radar.comps.size, held_out_test: radar.test, peer_odds_test: radar.odds.test, rows })}\n`);

// The page gets the raw snapshot and recomputes; the check lets it prove it matches board.json.
// FNV-1a over "slug:value" lines, the same digest the page takes of its own board.
let h = 0x811c9dc5;
const lines = rows.map((r: any) => `${r.slug}:${r.implied_value_usd}`).join('\n');
for (let i = 0; i < lines.length; i++) { h ^= lines.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
const check = { rows: rows.length, sum: rows.reduce((s: number, r: any) => s + r.implied_value_usd, 0), top: rows[0].slug, hash: h.toString(16).padStart(8, '0') };
const slim = { as_of: snap.as_of, source: snap.source, floor_usd: snap.floor_usd, watchlist: snap.watchlist, protocols: snap.protocols };
writeFileSync(join(out, 'data.js'), `window.SNAPSHOT=${JSON.stringify(slim)};\nwindow.BOARD_CHECK=${JSON.stringify(check)};\n`);

function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from).filter((n) => !n.startsWith('.') && statSync(join(from, n)).isFile()).sort();
  for (const n of names) copyFileSync(join(from, n), join(to, n));
  return names;
}
const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) fail(`screenshots/ holds ${shots.length} images; hand in 3`);

const dossier = buildDossier(out, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
if (dossier.length > 1_572_864) fail(`dossier.json is ${dossier.length} bytes; the gate takes 1.5 MiB`);
writeFileSync(join(out, 'dossier.json'), dossier);

process.stdout.write(
  `launch radar: ${snap.protocols.length} protocols, ${rows.length} pre-token rows ranked (${snap.watchlist.length} watchlist), ` +
    `${radar.live.length} trading comps, ${radar.aside.length} set aside; top ${rows[0].name}\n` +
    `launch radar: wrote board.json, data.js, dashboard/ (${dash.length} files), screenshots/ (${shots.length}) and dossier.json to ${out}\n`,
);
