import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { investigate, verdictFor, authKnown, authActive } from '../server.mjs';
import { readSnapshot, saveSnapshot, compareSnapshots } from '../snapshots.mjs';

const wallet = 'cb4GFRgEitfu5qtxfRMiqzsaVPwgbD3HEor4cs2jFpn';
const token = '8TiMkgvsrat9tM2esko8zVTt99LZLpefUM4SnZaziXaQ';
const native = '11111111111111111111111111111111';
const fixtureCall = (config = {}) => async (step, endpoint, params, meta) => {
  let data;
  let error = config.fail === step ? 'HTTP 503' : null;
  if (step === 'balances') data = config.malformed ? {} : { data: { attributes: {
    total_value_usd: config.empty ? 0 : 1000, total_holdings: config.empty ? 0 : 2,
    balances: config.empty ? [] : [
      { address: token, symbol: 'TEST', value_usd: 500, balance: 50, price_usd: 10, h24_price_change_percentage: 0 },
      { address: native, symbol: 'SOL', value_usd: 500, balance: 5, price_usd: 100, h24_price_change_percentage: 0 },
    ],
  } } };
  if (step === 'token_info') {
    assert.deepEqual(params, {}, 'token info must not receive unsupported include=top_pools');
    data = { data: { attributes: {
      gt_score: 80, mint_authority: config.activeMint ? token : 'no', freeze_authority: 'no',
    } } };
  }
  if (step === 'token_pools') data = { included: [{ type: 'pool', attributes: { address: token, name: 'TEST/SOL', reserve_in_usd: 20000 } }] };
  if (step === 'wallet_pnl') data = { data: { attributes: { token_stats: [], total_realized_pnl_usd: 0, total_unrealized_pnl_usd: 0 } } };
  return { data: error ? null : data, cite: { step, endpoint, params: new URLSearchParams(params).toString(), fields: meta.fields, http: error ? 503 : 200, error, ms: 1 } };
};
const run = (config, extra = {}) => investigate(wallet, { call: fixtureCall(config), paceMs: 0, persistSnapshots: false, ...extra });

test('revoked, active, and unknown authorities remain distinct', () => {
  assert.equal(authKnown(null), false);
  assert.equal(authKnown(''), false);
  assert.equal(authActive('NO'), false);
  assert.equal(authActive(false), false);
  assert.equal(authActive(token), true);
  assert.equal(verdictFor({ mint_authority: token }).points, 40);
});
test('wallet score is correctly value weighted on a 0-100 scale', async () => {
  const r = await run({ activeMint: true });
  assert.equal(r.verdicts[0].points, 40);
  assert.equal(r.overall.score, 20);
  assert.equal(r.overall.verdict, 'HIGH RISK');
  assert.equal(r.coverage.unscored_share_pct, 0);
});
test('failed token info produces unknown rather than a clean pass', async () => {
  const r = await run({ fail: 'token_info' });
  assert.equal(r.verdicts[0].verdict, 'UNKNOWN');
  assert.equal(r.overall.verdict, 'UNKNOWN');
  assert.equal(r.coverage.unscored_share_pct, 50);
  assert.ok(r.data_quality.failed_calls.some(c => c.startsWith('token_info:')));
});
test('known risk survives missing liquidity and overrides unknown overall label', async () => {
  const r = await run({ activeMint: true, fail: 'token_pools' });
  assert.equal(r.verdicts[0].verdict, 'INVESTIGATE');
  assert.equal(r.overall.verdict, 'HIGH RISK');
  assert.equal(r.coverage.unscored_share_pct, 50);
});
test('balances failure and malformed balances are unknown, not empty', async () => {
  for (const config of [{ fail: 'balances' }, { malformed: true }]) {
    const r = await run(config);
    assert.equal(r.overall.verdict, 'UNKNOWN');
    assert.equal(r.total_value_usd, null);
    assert.equal(r.overall.score, null);
  }
});
test('an empty successful balances result remains explicitly empty', async () => {
  const r = await run({ empty: true });
  assert.equal(r.overall.verdict, 'EMPTY');
  assert.equal(r.overall.score, null);
  assert.equal(r.coverage.unscored_share_pct, 0);
});
test('API wallet PnL zero does not fabricate missing token rows', async () => {
  const r = await run({});
  assert.equal(r.pnl_totals.realized_pnl_usd, 0);
  assert.equal(r.verdicts[0].realized_pnl_usd, null);
  assert.match(r.brief.find(b => b.heading === 'Lifetime PnL').text, /no individual PnL row/);
  assert.ok(r.data_quality.unknowns.includes('no PnL row for TEST'));
});
test('snapshot persists consecutive checks and preserves baseline on API failure', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tailwatch-test-'));
  try {
    const first = await run({}, { persistSnapshots: true, snapshotDir: directory });
    assert.equal(first.delta.baseline_at, null);
    const second = await run({ activeMint: true }, { persistSnapshots: true, snapshotDir: directory });
    assert.equal(second.delta.baseline_at, first.generated_at);
    assert.ok(second.delta.changes.some(c => c.field === 'mint_authority'));
    assert.equal(second.delta.score_change, 20);
    const saved = fs.readFileSync(path.join(directory, wallet + '.json'), 'utf8');
    await run({ fail: 'balances' }, { persistSnapshots: true, snapshotDir: directory });
    assert.equal(fs.readFileSync(path.join(directory, wallet + '.json'), 'utf8'), saved);
    assert.equal(readSnapshot(wallet, directory).overall.score, 20);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
test('snapshot thresholds suppress noise and removals do not imply sales', () => {
  const prev = { generated_at: '2026-12-04T00:00:00Z', total_value_usd: 100, overall: { score: 0 }, verdicts: [{ token_address: token, native: false, symbol: 'TEST', value_usd: 100, liquidity_usd: 2000, gt_score: 80, verdict: 'OK' }] };
  const cur = structuredClone(prev);
  cur.verdicts[0].value_usd = 103;
  assert.equal(compareSnapshots(prev, cur).changes.length, 0);
  cur.verdicts[0].value_usd = 110;
  assert.ok(compareSnapshots(prev, cur).changes.some(c => c.field === 'value_usd'));
  cur.verdicts = [];
  assert.match(compareSnapshots(prev, cur).changes[0].after, /not proof of a sale/);
});
test('snapshot path rejects traversal', () => {
  assert.throws(() => readSnapshot('../escape'), /invalid snapshot wallet/);
});
