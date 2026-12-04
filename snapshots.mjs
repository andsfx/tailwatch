import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), '.tailwatch');
const fileFor = (wallet, directory = process.env.TAILWATCH_DATA_DIR || defaultDirectory) => {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) throw new Error('invalid snapshot wallet');
  return path.join(directory, wallet + '.json');
};
export function readSnapshot(wallet, directory) {
  try { return JSON.parse(fs.readFileSync(fileFor(wallet, directory), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
export function saveSnapshot(result, directory) {
  const file = fileFor(result.wallet, directory);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.tmp';
  const snapshot = { wallet: result.wallet, generated_at: result.generated_at, overall: result.overall,
    total_value_usd: result.total_value_usd, verdicts: result.verdicts };
  fs.writeFileSync(tmp, JSON.stringify(snapshot), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
export function compareSnapshots(previous, current) {
  if (!previous) return { baseline_at: null, changes: [], note: 'First successful check. Run this wallet again to compare observed changes.' };
  const before = new Map((previous.verdicts || []).map(v => [v.token_address + ':' + v.native, v]));
  const after = new Map((current.verdicts || []).map(v => [v.token_address + ':' + v.native, v]));
  const changes = [];
  for (const [key, v] of after) {
    const old = before.get(key);
    if (!old) { changes.push({ symbol: v.symbol, token_address: v.token_address, field: 'position', before: null, after: 'now in analyzed set' }); continue; }
    for (const field of ['verdict', 'mint_authority', 'freeze_authority']) {
      if (old[field] != null && v[field] != null && old[field] !== v[field])
        changes.push({ symbol: v.symbol, token_address: v.token_address, field, before: old[field], after: v[field] });
    }
    for (const field of ['value_usd', 'liquidity_usd', 'gt_score']) {
      if (old[field] == null || v[field] == null) continue;
      const abs = v[field] - old[field];
      const pct = old[field] ? abs / Math.abs(old[field]) * 100 : null;
      if ((field === 'gt_score' && Math.abs(abs) >= 5) || (field !== 'gt_score' && Math.abs(abs) >= 1 && (pct == null || Math.abs(pct) >= 5)))
        changes.push({ symbol: v.symbol, token_address: v.token_address, field, before: old[field], after: v[field], change_pct: pct });
    }
  }
  for (const [key, old] of before) if (!after.has(key))
    changes.push({ symbol: old.symbol, token_address: old.token_address, field: 'position', before: 'in previous analyzed set', after: 'no longer in analyzed set; not proof of a sale' });
  return { baseline_at: previous.generated_at, current_at: current.generated_at, changes,
    value_change_usd: previous.total_value_usd != null && current.total_value_usd != null ? current.total_value_usd - previous.total_value_usd : null,
    score_change: previous.overall?.score != null && current.overall?.score != null ? current.overall.score - previous.overall.score : null,
    note: 'Compares consecutive successful balance observations. Value changes combine price and balance effects. The analyzed set is capped at ten positions; removals do not establish sales. Changes shown: >=5% and >=$1 for value/liquidity, >=5 points for GT Score, and verdict/authority changes.' };
}
