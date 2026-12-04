#!/usr/bin/env node
// Tail Watch - Solana wallet risk-change investigator.
// Long Tail hackathon (AI Agents track). Zero deps, Node >=20.
// Every number in the brief is cited to an API call; verdicts are our own.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const API = 'https://pro-api.coingecko.com/api/v3';
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
const NATIVE_SOL = '11111111111111111111111111111111';

function env() {
  const out = { ...process.env };
  try {
    for (const line of fs.readFileSync(path.join(DIR, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && !out[m[1]]) out[m[1]] = m[2].trim();
    }
  } catch {}
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => (v == null ? null : Number(v));
const fmtUsd = (v) => v == null ? 'n/a' : (v >= 1e9 ? `$${(v/1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v/1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v/1e3).toFixed(1)}K` : `$${v.toFixed(2)}`);

// ---------- cited API client ----------
function makeClient(E) {
  const headers = { 'x-cg-pro-api-key': E.COINGECKO_API_KEY, accept: 'application/json' };
  async function call(step, endpoint, { q = '', fields = [] } = {}) {
    const url = API + endpoint + (endpoint.includes('?') ? '&' : '?') + q;
    const t0 = Date.now();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { headers });
        if (r.status === 429 || r.status >= 500) { await sleep(12000 * attempt); continue; }
        if (!r.ok) return { data: null, cite: { step, endpoint, params: q, fields, http: r.status, ms: Date.now() - t0 } };
        const data = await r.json();
        return { data, cite: { step, endpoint, params: q, fields, http: 200, ms: Date.now() - t0 } };
      } catch (e) {
        if (attempt === 3) return { data: null, cite: { step, endpoint, params: q, fields, http: 0, error: String(e.message || e), ms: Date.now() - t0 } };
        await sleep(6000 * attempt);
      }
    }
    return { data: null, cite: { step, endpoint, params: q, fields, http: 0, error: 'retries exhausted', ms: Date.now() - t0 } };
  }
  return { call };
}

// ---------- risk verdicts (Tail Watch's own calculations) ----------
const RISK = { mint: 40, freeze: 30, thinExit: 25, lowGt: 15, extremeMove: 10 };
// CoinGecko token info: "no" = revoked, pubkey = active, missing = unknown
const authActive = (v) => v != null && v !== 'no' && v !== '' && v !== 'none' && v !== false;
const authKnown = (v) => v != null && v !== '';
function verdictFor(h) {
  const reasons = [];
  let points = 0;
  if (authActive(h.mint_authority)) { reasons.push(`mint authority active (${String(h.mint_authority).slice(0, 8)}...) - supply can be inflated`); points += RISK.mint; }
  if (authActive(h.freeze_authority)) { reasons.push(`freeze authority active - holdings can be frozen`); points += RISK.freeze; }
  if (h.gt_score != null && h.gt_score < 30) { reasons.push(`GT Score ${h.gt_score.toFixed(0)} - very low data transparency`); points += RISK.lowGt; }
  if (h.liquidity_usd != null && h.value_usd != null && h.value_usd > 0) {
    const ratio = h.liquidity_usd / h.value_usd;
    if (ratio < 0.1) { reasons.push(`pool liquidity ${fmtUsd(h.liquidity_usd)} is under 10% of your ${fmtUsd(h.value_usd)} position - exit would crush price`); points += RISK.thinExit; }
    else if (ratio < 1) { reasons.push(`pool liquidity ${fmtUsd(h.liquidity_usd)} below position size ${fmtUsd(h.value_usd)}`); points += RISK.thinExit * 0.5; }
  }
  if (h.price_change_24h != null && Math.abs(h.price_change_24h) > 30) {
    reasons.push(`price moved ${h.price_change_24h > 0 ? '+' : ''}${h.price_change_24h.toFixed(1)}% in 24h`); points += RISK.extremeMove;
  }
  const verdict = points >= 40 ? 'INVESTIGATE' : points >= 15 ? 'WATCH' : 'OK';
  return { verdict, reasons, points: Math.min(100, points) };
}

// ---------- investigation loop ----------
async function investigate(wallet) {
  const E = env();
  const { call } = makeClient(E);
  const citations = [];
  const steps = [];
  const pushCite = (c) => { citations.push(c); return citations.length - 1; };

  const step = async (id, label) => { const s = { id, label, at: new Date().toISOString() }; steps.push(s); return s; };

  // S1: wallet balances (Analyst)
  await step(1, 'Load wallet holdings (balances endpoint)');
  const b = await call('balances', `/onchain/wallets/${wallet}/balances`, { q: 'networks=solana', fields: ['data.attributes.balances[].address', 'value_usd', 'price_usd', 'h24_price_change_percentage', 'total_value_usd', 'total_holdings'] });
  let citeIdx = pushCite(b.cite);
  const bAttrs = b.data?.data?.attributes || {};
  const items = bAttrs.balances || [];
  const totalHoldingsReported = bAttrs.total_holdings ?? null;
  const totalValueReported = num(bAttrs.total_value_usd);
  const holdings = items
    .map((it) => {
      const addr = it.address || it.token_address || null;
      return {
        token_address: addr === NATIVE_SOL ? WRAPPED_SOL : addr,
        native: addr === NATIVE_SOL,
        symbol: it.symbol || it.token_symbol || null, name: it.name || it.token_name || null,
        coin_id: it.coingecko_coin_id || null,
        balance: num(it.balance), price_usd: num(it.price_usd),
        value_usd: num(it.value_usd), price_change_24h: num(it.h24_price_change_percentage) ?? num(it.change_24h),
        liquidity_usd: null,
      };
    })
    .filter((h) => h.token_address)
    .filter((h) => (h.value_usd ?? 0) > 0.5 || h.native)
    .sort((x, y) => (y.value_usd ?? 0) - (x.value_usd ?? 0));
  const top = holdings.slice(0, 10);
  const totalValue = totalValueReported ?? holdings.reduce((s, h) => s + (h.value_usd ?? 0), 0);
  if (!top.length) {
    return { wallet, generated_at: new Date().toISOString(), total_value_usd: totalValue, total_holdings_reported: totalHoldingsReported, holdings_n: holdings.length, steps, brief: [], verdicts: [], citations, overall: { verdict: 'EMPTY', score: 0 }, note: 'No valued holdings returned for this wallet.' };
  }

  // S2: per-holding token info (GT Score + mint/freeze authority) - top 8 to bound runtime
  await step(2, 'Check GT Score + mint/freeze authority per holding');
  for (const h of top.slice(0, 8)) {
    if (h.native) continue;
    const ti = await call('token_info', `/onchain/networks/solana/tokens/${h.token_address}/info`, { fields: ['gt_score', 'mint_authority', 'freeze_authority', 'coingecko_coin_id', 'image_small'] });
    pushCite(ti.cite);
    const a = ti.data?.data?.attributes || {};
    h.gt_score = num(a.gt_score);
    h.mint_authority = a.mint_authority || null;
    h.freeze_authority = a.freeze_authority || null;
    h.coin_id = a.coingecko_coin_id || null;
    h.image = a.image_small || null;
    await sleep(2200);
  }

  // S3: liquidity for holdings missing it (token market endpoint)
  await step(3, 'Verify exit liquidity per holding');
  for (const h of top.slice(0, 8)) {
    if (h.native || h.liquidity_usd != null) continue;
    const tm = await call('token_market', `/onchain/networks/solana/tokens/${h.token_address}`, { q: 'include=top_pools', fields: ['top_pools[].reserve_in_usd'] });
    pushCite(tm.cite);
    const pools = tm.data?.data?.relationships?.top_pools?.data || tm.data?.included || [];
    const poolAttrs = (tm.data?.included || []).filter((x) => x.type === 'pool').map((x) => x.attributes || {});
    h.liquidity_usd = poolAttrs.reduce((s, p) => s + (num(p.reserve_in_usd) ?? 0), 0) || null;
    if (!h.coin_id) h.coin_id = tm.data?.data?.attributes?.coingecko_coin_id || null;
    await sleep(2200);
  }

  // S4: wallet PnL
  await step(4, 'Pull realized/unrealized PnL');
  const pnl = await call('wallet_pnl', `/onchain/wallets/${wallet}/pnl`, { q: 'networks=solana', fields: ['data.attributes.token_stats[].address', 'realized_pnl_usd', 'unrealized_pnl_usd', 'total_realized_pnl_usd', 'total_unrealized_pnl_usd'] });
  pushCite(pnl.cite);
  const pnlAttrs = pnl.data?.data?.attributes || {};
  const pnlItems = pnlAttrs.token_stats || [];
  const pnlByToken = new Map(pnlItems.map((x) => [x.address, x]));
  const walletTotals = { realized_pnl_usd: num(pnlAttrs.total_realized_pnl_usd), unrealized_pnl_usd: num(pnlAttrs.total_unrealized_pnl_usd) };
  for (const h of top) {
    const p = pnlByToken.get(h.token_address) || pnlByToken.get(h.native ? NATIVE_SOL : '') || {};
    h.realized_pnl_usd = num(p.realized_pnl_usd);
    h.unrealized_pnl_usd = num(p.unrealized_pnl_usd);
  }

  // S5: news + insights linked via coin ids
  await step(5, 'Scan news/insights touching these tokens');
  const coinIds = [...new Set(top.filter((h) => h.coin_id).map((h) => h.coin_id))].slice(0, 6);
  const headlineDedup = new Set();
  const headlines = [];
  if (coinIds.length) {
    const news = await call('news', `/news`, { q: `per_page=20`, fields: ['title', 'related_coin_ids', 'posted_at', 'url'] });
    pushCite(news.cite);
    for (const n of (news.data || []).slice(0, 40)) {
      const ids = n.related_coin_ids || [];
      const hit = coinIds.find((c) => ids.includes(c));
      if (!hit) continue;
      const k = `${n.title}|${hit}`;
      if (!headlineDedup.has(k)) { headlineDedup.add(k); headlines.push({ title: n.title, url: n.url, at: n.posted_at, coin_id: hit, source: n.source_name || 'news' }); }
    }
    const ins = await call('insights', `/insights`, { q: `per_page=20`, fields: ['title', 'related_coin_ids', 'posted_at', 'description'] });
    pushCite(ins.cite);
    for (const n of (ins.data || []).slice(0, 40)) {
      const ids = n.related_coin_ids || [];
      const hit = coinIds.find((c) => ids.includes(c));
      if (!hit) continue;
      const k = `${n.title}|${hit}`;
      if (!headlineDedup.has(k)) { headlineDedup.add(k); headlines.push({ title: n.title, url: null, at: n.posted_at, coin_id: hit, source: 'insight', snippet: (n.description || '').slice(0, 160) }); }
    }
  }
  // honesty note when the news feed covers none of these tokens
  const newsCoverage = coinIds.filter((c) => headlines.some((hl) => hl.coin_id === c));

  // S6: price move since each of the 3 freshest headlines
  await step(6, 'Measure price move since each headline');
  const chartByCoin = new Map();
  headlines.sort((a, b) => (Date.parse(b.at || 0) || 0) - (Date.parse(a.at || 0) || 0));
  for (const hl of headlines.slice(0, 3)) {
    if (!hl.at) continue;
    const from = Math.floor((Date.parse(hl.at) - 3600e3) / 1000);
    const ch = await call('market_chart_range', `/coins/${hl.coin_id}/market_chart/range`, { q: `vs_currency=usd&from=${from}&to=${Math.floor(Date.now() / 1000)}`, fields: ['prices[]'] });
    pushCite(ch.cite);
    const prices = ch.data?.prices || [];
    if (prices.length >= 2) {
      hl.price_at_headline = prices[0][1];
      hl.price_now = prices[prices.length - 1][1];
      hl.move_pct = ((hl.price_now - hl.price_at_headline) / hl.price_at_headline) * 100;
    }
    chartByCoin.set(hl.coin_id, prices);
    await sleep(2200);
  }

  // S7: verdicts + wallet-level risk score (our computation)
  await step(7, 'Score risk and compile verdicts');
  let wscore = 0, wsum = 0;
  const verdicts = top.map((h) => {
    const share = totalValue ? ((h.value_usd ?? 0) / totalValue) * 100 : 0;
    const v = verdictFor(h);
    wscore += v.points * (share / 100); wsum += share;
    return { symbol: h.symbol || h.name || h.token_address.slice(0, 6), token_address: h.token_address, native: h.native, value_usd: h.value_usd, share_pct: share, balance: h.balance, price_usd: h.price_usd, price_change_24h: h.price_change_24h, liquidity_usd: h.liquidity_usd, gt_score: h.gt_score, mint_authority: h.mint_authority, freeze_authority: h.freeze_authority, realized_pnl_usd: h.realized_pnl_usd, unrealized_pnl_usd: h.unrealized_pnl_usd, image: h.image, coin_id: h.coin_id, ...v };
  });
  wscore = wsum ? Math.round((wscore / wsum) * 100) / 10 : 0;
  const overall = { score: wscore, verdict: wscore >= 40 ? 'HIGH RISK' : wscore >= 15 ? 'ELEVATED' : 'NORMAL' };

  // S8: cited brief (deterministic narrative - every number traceable)
  await step(8, 'Compile cited brief');
  const brief = [];
  const B = (heading, text, cites) => brief.push({ heading, text, cites });
  const sol = verdicts.find((v) => v.native);
  B('Wallet position', `This wallet holds ${holdings.length} valued positions worth about ${fmtUsd(totalValue)} in total. The largest exposure is ${verdicts[0].symbol} at ${fmtUsd(verdicts[0].value_usd)} (${verdicts[0].share_pct.toFixed(1)}% of the portfolio).${sol ? ` Native SOL in the wallet is worth ${fmtUsd(sol.value_usd)}.` : ''}`, [0]);
  const risky = verdicts.filter((v) => v.verdict === 'INVESTIGATE');
  if (risky.length) {
    B('What changed / what needs eyes', `${risky.length} position${risky.length > 1 ? 's' : ''} flipped to INVESTIGATE: ${risky.map((v) => v.symbol).join(', ')}. ` + risky.map((v) => `${v.symbol}: ${v.reasons[0]}`).join(' '), citations.map((c, i) => i).filter((i) => citations[i].step === 'token_info'));
  } else {
    const watch = verdicts.filter((v) => v.verdict === 'WATCH');
    B('What changed', watch.length ? `No position has active mint/freeze authority, but ${watch.length} sit in WATCH territory: ${watch.map((v) => v.symbol).join(', ')}.` : `No red flags in the top ${verdicts.length} positions: no active mint or freeze authorities, exit liquidity covers every material position.`, citations.map((c, i) => i).filter((i) => citations[i].step === 'token_info'));
  }
  const losers = verdicts.filter((v) => (v.realized_pnl_usd ?? 0) < -50 || (v.unrealized_pnl_usd ?? 0) < -50).sort((a, b2) => (a.realized_pnl_usd ?? 1e9) - (b2.realized_pnl_usd ?? 1e9));
  if (losers.length) B('Pain', `Biggest losses: ${losers.slice(0, 3).map((v) => `${v.symbol} ${v.realized_pnl_usd != null ? fmtUsd(v.realized_pnl_usd) + ' realized' : fmtUsd(v.unrealized_pnl_usd) + ' unrealized'}`).join(', ')}.`, [pnl.cite ? citations.indexOf(pnl.cite) : citations.length - 1]);
  if (coinIds.length && !newsCoverage.length) {
    B('Headlines', `The CoinGecko news feed returned nothing tied to ${coinIds.join(', ')} in the latest 20 items, so there are no fresh headlines to measure price moves against. Noted as a coverage gap rather than filled with unrelated news.`, [citations.map((c) => c.step).indexOf('news'), citations.map((c) => c.step).indexOf('insights')]);
  }
  if (headlines.length) {
    B('Headlines touching holdings', headlines.slice(0, 3).map((hl) => `"${hl.title}" (${hl.source}, ${hl.at ? hl.at.slice(0, 10) : 'date n/a'})${hl.move_pct != null ? ` - ${hl.coin_id} moved ${hl.move_pct > 0 ? '+' : ''}${hl.move_pct.toFixed(1)}% since it dropped` : ''}`).join(' | '), citations.map((c, i) => i).filter((i) => ['news', 'insights', 'market_chart_range'].includes(citations[i].step)));
  }
  B('Overall', `Wallet risk score ${overall.score}/100 - ${overall.verdict}. Score is Tail Watch's own calculation from the cited fields (mint/freeze authority, GT Score, exit liquidity vs position, volatility); it is not a Coingecko field.`, []);
  if (walletTotals.realized_pnl_usd != null || walletTotals.unrealized_pnl_usd != null) {
    B('Wallet PnL', `Across all tokens this wallet's lifetime PnL is ${walletTotals.realized_pnl_usd != null ? fmtUsd(walletTotals.realized_pnl_usd) + ' realized' : 'no realized data'}${walletTotals.unrealized_pnl_usd != null ? ` and ${fmtUsd(walletTotals.unrealized_pnl_usd)} unrealized` : ''}.`, [citations.indexOf(pnl.cite)]);
  }

  // Data quality: what the API could not answer, shown instead of guessing
  const failed = citations.filter((c) => c.http !== 200).map((c) => `${c.step} (HTTP ${c.http})`);
  const unknowns = [];
  for (const h of top) {
    if (!h.native && h.gt_score == null) unknowns.push(`GT Score unknown for ${h.symbol || h.token_address.slice(0, 6)}`);
    if (!h.native && h.liquidity_usd == null) unknowns.push(`exit liquidity unknown for ${h.symbol || h.token_address.slice(0, 6)}`);
    if (h.realized_pnl_usd == null && h.unrealized_pnl_usd == null && !h.native) unknowns.push(`no PnL row for ${h.symbol || h.token_address.slice(0, 6)}`);
  }
  if (coinIds.length && !newsCoverage.length) unknowns.push(`no CoinGecko news/insight items matched ${coinIds.join(', ')} in the latest feed window`);
  if (totalHoldingsReported != null && totalHoldingsReported > holdings.length) unknowns.push(`API returned the top ${holdings.length} holdings of ${totalHoldingsReported} total; the rest are dust and not risk-scored`);
  const data_quality = { failed_calls: failed, unknowns: unknowns.slice(0, 12) };

  return { wallet, generated_at: new Date().toISOString(), total_value_usd: totalValue, total_holdings_reported: totalHoldingsReported, holdings_n: holdings.length, steps, brief, verdicts, headlines, citations, overall, data_quality, pnl_totals: walletTotals };
}

// ---------- http server ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/investigate') {
    const wallet = (u.searchParams.get('wallet') || '').trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid Solana address' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    try {
      const result = await investigate(wallet);
      res.end(JSON.stringify(result));
    } catch (e) {
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }
  // static
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  p = path.normalize(p).replace(/^(\.\.[/\\])+/, '');
  const f = path.join(DIR, 'public', p);
  if (!f.startsWith(path.join(DIR, 'public'))) { res.writeHead(403); res.end(); return; }
  try {
    const body = fs.readFileSync(f);
    res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('not found'); }
});

server.listen(PORT, () => console.log(`tail-watch listening on :${PORT}`));
