#!/usr/bin/env node
// Tail Watch - Solana wallet risk-change investigator.
// Long Tail hackathon (AI Agents track). Zero deps, Node >= 20.
//
// Design: every number in the brief is cited to the CoinGecko call that produced it.
// Verdicts, scores and the risk threshold are Tail Watch's own calculations.
// A wallet is only "normal" when the checks that could raise its score actually ran;
// a skipped or failed check is reported as a coverage gap, never as a pass.
//
// Routes:
//   GET /api/investigate?wallet=<base58>   full investigation (JSON)
//   GET /api/health                        liveness
//   GET /                                  dashboard (public/index.html)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareSnapshots, readSnapshot, saveSnapshot } from './snapshots.mjs';
import { createAiBrief } from './agent.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const API = 'https://pro-api.coingecko.com/api/v3';
const WRAPPED_SOL = 'So11111111111111111111111111111111111111112';
const NATIVE_SOL = '11111111111111111111111111111111';

const TOP_HOLDINGS = 10;      // ranked by value
const DEPTH_HOLDINGS = 8;     // per-token token_info / top_pools depth calls
const NEWS_COINS = 6;         // coin ids used to scan news + insights
const MAX_HEADLINES_TIMED = 3; // how many headlines get a market_chart anchor
const PACE_MS = 2200;         // Analyst tier pacing between on-chain calls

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
const num = (v) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const fmtUsd = (v) => v == null ? 'n/a' : (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) < 1 ? 4 : 2 });
const pctText = (v) => v == null ? 'n/a' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const shortAddr = (a) => a ? `${a.slice(0, 6)}...${a.slice(-4)}` : '?';

// ---------- cited API client ----------
function makeClient(E) {
  const headers = { 'x-cg-pro-api-key': E.COINGECKO_API_KEY || '', accept: 'application/json' };
  async function call(step, endpoint, params = {}, { q = '', fields = [] } = {}) {
    const query = new URLSearchParams(params).toString() || q;
    const url = API + endpoint + (query ? '?' + query : '');
    const cite = { step, endpoint, params: query, fields, url: url.replace(/x_cg_pro_api_key=[^&]*/g, ''), http: null, ms: null, error: null };
    const t0 = Date.now();
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
        cite.http = r.status;
        cite.ms = Date.now() - t0;
        if (r.status === 429 || r.status >= 500) {
          if (attempt < 3) { await sleep(4000 * attempt); continue; }
          cite.error = `HTTP ${r.status} after ${attempt} attempts`;
          return { data: null, cite };
        }
        if (!r.ok) {
          cite.error = `HTTP ${r.status}`;
          return { data: null, cite };
        }
        return { data: await r.json(), cite };
      } catch (e) {
        cite.ms = Date.now() - t0;
        if (attempt === 3) { cite.http = 0; cite.error = String(e.message || e); return { data: null, cite }; }
        await sleep(2500 * attempt);
      }
    }
    return { data: null, cite };
  }
  return { call };
}

// ---------- risk model ----------
// CoinGecko token info: "no" / "none" / false = revoked; missing or empty = unknown.
const REVOKED = new Set(['no', 'none', false]);
const authKnown = (v) => v != null && v !== '';
const authActive = (v) => authKnown(v) && !REVOKED.has(typeof v === 'string' ? v.toLowerCase() : v);

const RISK = {
  mint: 40,        // supply can be inflated under you
  freeze: 30,      // your tokens can be frozen
  thinExit: 25,    // pool liquidity under 10% of the position
  belowExit: 12,   // pool liquidity under the position size
  lowGt: 15,       // GT Score below 30 (thin data transparency)
  veryLowGt: 8,    // extra when below 15
  crash: 12,       // price -30% or worse in 24h
  pump: 8,         // price +300% or more in 24h
  concentrated: 10,// single position above 60% of the portfolio
};

function verdictFor(h, ctx = {}) {
  const reasons = [];
  let points = 0;
  if (authActive(h.mint_authority)) { reasons.push(`mint authority is active (${shortAddr(h.mint_authority)}) - supply can be inflated`); points += RISK.mint; }
  if (authActive(h.freeze_authority)) { reasons.push('freeze authority is active - holdings can be frozen'); points += RISK.freeze; }
  if (h.gt_score != null) {
    if (h.gt_score < 15) { reasons.push(`GT Score ${h.gt_score.toFixed(0)} - almost no data transparency`); points += RISK.lowGt + RISK.veryLowGt; }
    else if (h.gt_score < 30) { reasons.push(`GT Score ${h.gt_score.toFixed(0)} - very low data transparency`); points += RISK.lowGt; }
  }
  if (h.liquidity_usd != null && h.value_usd != null && h.value_usd > 0 && !h.native) {
    const ratio = h.liquidity_usd / h.value_usd;
    if (ratio < 0.1) { reasons.push(`pool liquidity ${fmtUsd(h.liquidity_usd)} is under 10% of the ${fmtUsd(h.value_usd)} position - exiting would move the price`); points += RISK.thinExit; }
    else if (ratio < 1) { reasons.push(`pool liquidity ${fmtUsd(h.liquidity_usd)} is below the ${fmtUsd(h.value_usd)} position size`); points += RISK.belowExit; }
  }
  if (h.price_change_24h != null) {
    if (h.price_change_24h <= -30) { reasons.push(`price fell ${pctText(h.price_change_24h)} in 24h`); points += RISK.crash; }
    else if (h.price_change_24h >= 300) { reasons.push(`price rose ${pctText(h.price_change_24h)} in 24h - verify the move is organic`); points += RISK.pump; }
  }
  if (ctx.portfolioSharePct != null && ctx.portfolioSharePct > 60) {
    reasons.push(`${ctx.portfolioSharePct.toFixed(1)}% of the portfolio sits in this one token`);
    points += RISK.concentrated;
  }
  const verdict = points >= 40 ? 'INVESTIGATE' : points >= 15 ? 'WATCH' : 'OK';
  return { verdict, reasons, points: Math.min(100, points) };
}

// Parse the real Analyst response shapes defensively: known paths first, then a shallow fallback.
function pick(obj, ...paths) {
  for (const p of paths) {
    let cur = obj;
    let ok = true;
    for (const key of p.split('.')) {
      if (cur == null || typeof cur !== 'object') { ok = false; break; }
      cur = cur[key];
    }
    if (ok && cur !== undefined && cur !== null) return cur;
  }
  return null;
}

// ---------- investigation ----------
async function investigateCore(wallet, options = {}) {
  const E = env();
  const call = options.call || makeClient(E).call;
  const pace = options.paceMs ?? PACE_MS;
  const citations = [];
  const steps = [];
  const warnings = [];
  const started = Date.now();

  const pushCite = (c) => { citations.push(c); return citations.length - 1; };
  const step = (n, label) => { steps.push({ id: n, label, at: new Date().toISOString() }); };
  const citeIdxFor = (stepName) => citations.map((c, i) => (c.step === stepName ? i : -1)).filter((i) => i >= 0);

  // S1: wallet holdings
  step(1, 'Load wallet token holdings (balances endpoint)');
  const b = await call('balances', `/onchain/wallets/${wallet}/balances`, { networks: 'solana' }, {
    fields: ['data.attributes.balances[].address', 'balance', 'value_usd', 'price_usd', 'h24_price_change_percentage', 'data.attributes.total_value_usd', 'data.attributes.total_holdings'],
  });
  b.cite.observed_at = new Date().toISOString();
  const bIdx = pushCite(b.cite);
  if (b.cite.error) warnings.push(`balances call failed (${b.cite.error}) - holdings are unknown, not empty`);
  const bAttrs = pick(b.data, 'data.attributes', 'attributes') || {};
  const balanceRows = pick(bAttrs, 'balances');
  if (!b.cite.error && !Array.isArray(balanceRows)) b.cite.error = 'balances response did not contain a balances array';
  const rawItems = Array.isArray(balanceRows) ? balanceRows : [];
  const totalHoldingsReported = num(pick(bAttrs, 'total_holdings', 'total_holdings_count'));
  const totalValueReported = num(pick(bAttrs, 'total_value_usd'));

  const holdings = rawItems.map((it) => {
    const attrs = it.attributes || it;
    const addr = pick(attrs, 'address', 'token_address', 'mint');
    const native = addr === NATIVE_SOL;
    return {
      token_address: native ? WRAPPED_SOL : addr,
      raw_address: addr,
      native,
      symbol: pick(attrs, 'symbol', 'token_symbol', 'base_token.symbol'),
      name: pick(attrs, 'name', 'token_name', 'base_token.name'),
      coin_id: pick(attrs, 'coingecko_coin_id', 'coin_id'),
      balance: num(pick(attrs, 'balance', 'amount')),
      price_usd: num(pick(attrs, 'price_usd', 'price')),
      value_usd: num(pick(attrs, 'value_usd', 'total_value_usd')),
      price_change_24h: num(pick(attrs, 'h24_price_change_percentage', 'change_24h', 'price_change_percentage_24h')),
      liquidity_usd: null,
      gt_score: null,
      mint_authority: null,
      freeze_authority: null,
    };
  })
    .filter((h) => h.token_address)
    .filter((h) => h.native || (h.value_usd ?? 0) > 0.5)
    .sort((x, y) => (y.value_usd ?? 0) - (x.value_usd ?? 0));

  const top = holdings.slice(0, TOP_HOLDINGS);
  const totalValue = totalValueReported ?? holdings.reduce((s, h) => s + (h.value_usd ?? 0), 0);

  if (!top.length) {
    if (!b.cite.error && (totalValue > 0 || totalHoldingsReported > 0)) b.cite.error = 'reported holdings exist but no usable valued balances were returned';
    return {
      wallet, generated_at: new Date().toISOString(), elapsed_ms: Date.now() - started,
      total_value_usd: b.cite.error ? null : totalValue, total_holdings_reported: totalHoldingsReported,
      holdings_n: 0, steps, brief: [], verdicts: [], headlines: [], citations,
      overall: { score: null, verdict: b.cite.error ? 'UNKNOWN' : 'EMPTY', level: 'unknown' },
      coverage: { scored_positions: 0, unscored_positions: 0, scored_share_pct: 0, unscored_share_pct: b.cite.error ? null : (totalValue > 0 ? 100 : 0), unscored_value_usd: b.cite.error ? null : totalValue },
      data_quality: { failed_calls: citations.filter((c) => c.error).map((c) => `${c.step}: ${c.error}`), unknowns: [], checks_run: b.cite.error ? [] : ['balances'], checks_skipped: [] },
      pnl_totals: { realized_pnl_usd: null, unrealized_pnl_usd: null },
      note: b.cite.error ? 'The balances endpoint did not answer, so this wallet could not be checked. That is not a clean result.' : 'The API returned no valued holdings for this wallet.',
    };
  }

  // S2: per-token info (mint/freeze authority, GT Score)
  step(2, 'Check mint/freeze authority and GT Score per holding');
  const depthTokens = top.filter((h) => !h.native).slice(0, DEPTH_HOLDINGS);
  for (const h of depthTokens) {
    const ti = await call('token_info', `/onchain/networks/solana/tokens/${h.token_address}/info`, {}, { fields: ['gt_score', 'mint_authority', 'freeze_authority', 'coingecko_coin_id', 'image_url'] });
    pushCite(ti.cite);
    const a = pick(ti.data, 'data.attributes', 'attributes') || {};
    h.gt_score = num(pick(a, 'gt_score'));
    h.mint_authority = pick(a, 'mint_authority');
    h.freeze_authority = pick(a, 'freeze_authority');
    h.coin_id = h.coin_id || pick(a, 'coingecko_coin_id');
    h.image = pick(a, 'image_url', 'image_small', 'image');
    ti.cite.evidence = { token: h.token_address, gt_score: h.gt_score, mint_authority: h.mint_authority, freeze_authority: h.freeze_authority };
    await sleep(pace);
  }

  // S3: exit liquidity from top pools
  step(3, 'Verify exit liquidity per holding');
  for (const h of depthTokens) {
    const tm = await call('token_pools', `/onchain/networks/solana/tokens/${h.token_address}`, { include: 'top_pools' }, { fields: ['included[].attributes.reserve_in_usd'] });
    pushCite(tm.cite);
    const included = tm.data?.included || [];
    const pools = included.filter((x) => x.type === 'pool').map((x) => x.attributes || {});
    const poolReserves = pools.map((p) => num(pick(p, 'reserve_in_usd'))).filter((v) => v != null);
    if (poolReserves.length) h.liquidity_usd = poolReserves.reduce((s, v) => s + v, 0);
    tm.cite.evidence = { token: h.token_address, reserves: poolReserves, total_top_pool_reserves_usd: h.liquidity_usd };
    h.top_pools = pools.map((p) => ({ address: p.address, name: p.name, reserve_usd: num(pick(p, 'reserve_in_usd')) })).filter((p) => p.reserve_usd != null).sort((a, b2) => b2.reserve_usd - a.reserve_usd).slice(0, 3);
    if (!h.coin_id) h.coin_id = pick(tm.data, 'data.attributes.coingecko_coin_id');
    await sleep(pace);
  }

  // S4: wallet PnL
  step(4, 'Pull realized and unrealized PnL');
  const pnl = await call('wallet_pnl', `/onchain/wallets/${wallet}/pnl`, { networks: 'solana' }, {
    fields: ['data.attributes.token_stats[].address', 'realized_pnl_usd', 'unrealized_pnl_usd', 'total_realized_pnl_usd', 'total_unrealized_pnl_usd'],
  });
  pushCite(pnl.cite);
  const pnlAttrs = pick(pnl.data, 'data.attributes', 'attributes') || {};
  const pnlItems = pick(pnlAttrs, 'token_stats') || [];
  const pnlByToken = new Map();
  for (const it of pnlItems) {
    const a = it.attributes || it;
    const keys = [pick(a, 'address', 'token_address'), pick(a, 'token_address')].filter(Boolean);
    for (const k of keys) pnlByToken.set(k, a);
  }
  const walletTotals = {
    realized_pnl_usd: num(pick(pnlAttrs, 'total_realized_pnl_usd', 'realized_pnl_usd')),
    unrealized_pnl_usd: num(pick(pnlAttrs, 'total_unrealized_pnl_usd', 'unrealized_pnl_usd')),
  };
  for (const h of top) {
    const a = pnlByToken.get(h.token_address) || pnlByToken.get(h.raw_address) || {};
    h.realized_pnl_usd = num(a.realized_pnl_usd);
    h.unrealized_pnl_usd = num(a.unrealized_pnl_usd);
  }

  // S5: news + insights linked by coin id
  step(5, 'Scan news and insights touching these tokens');
  const coinIds = [...new Set(top.map((h) => h.coin_id).filter(Boolean))].slice(0, NEWS_COINS);
  const headlines = [];
  const seen = new Set();
  if (coinIds.length) {
    const news = await call('news', '/news', { per_page: '20' }, { fields: ['title', 'related_coin_ids', 'posted_at', 'url', 'source_name'] });
    pushCite(news.cite);
    if (!news.cite.error && !Array.isArray(news.data)) news.cite.error = 'news response was not an array';
    for (const n of (Array.isArray(news.data) ? news.data : []).slice(0, 20)) {
      const ids = n.related_coin_ids || n.coins || [];
      const hit = coinIds.find((c) => ids.includes(c));
      if (!hit) continue;
      const key = `${n.title}|${hit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      headlines.push({ title: n.title, url: n.url || null, at: n.posted_at || n.created_at || null, coin_id: hit, source: n.source_name || 'news' });
    }
    const ins = await call('insights', '/insights', { per_page: '20' }, { fields: ['title', 'related_coin_ids', 'posted_at', 'description'] });
    pushCite(ins.cite);
    if (!ins.cite.error && !Array.isArray(ins.data)) ins.cite.error = 'insights response was not an array';
    for (const n of (Array.isArray(ins.data) ? ins.data : []).slice(0, 20)) {
      const ids = n.related_coin_ids || n.coins || [];
      const hit = coinIds.find((c) => ids.includes(c));
      if (!hit) continue;
      const key = `${n.title}|${hit}`;
      if (seen.has(key)) continue;
      seen.add(key);
      headlines.push({ title: n.title, url: null, at: n.posted_at || n.created_at || null, coin_id: hit, source: 'insight', snippet: String(n.description || '').slice(0, 200) });
    }
  }
  headlines.sort((a, b2) => (Date.parse(b2.at || 0) || 0) - (Date.parse(a.at || 0) || 0));

  // S6: price anchor since each headline
  step(6, 'Measure the price move since each headline');
  if (headlines.length) {
    for (const hl of headlines.slice(0, MAX_HEADLINES_TIMED)) {
      if (!hl.at || !Number.isFinite(Date.parse(hl.at)) || Date.parse(hl.at) >= Date.now()) continue;
      const from = Math.floor(Date.parse(hl.at) / 1000);
      const to = Math.floor(Date.now() / 1000);
      const ch = await call('market_chart_range', `/coins/${hl.coin_id}/market_chart/range`, { vs_currency: 'usd', from: String(from), to: String(to) }, { fields: ['prices[]'] });
      pushCite(ch.cite);
      const prices = ch.data?.prices || [];
      if (prices.length >= 2) {
        hl.price_anchor_at = new Date(prices[0][0]).toISOString();
        const p0 = prices[0][1];
        const pN = prices[prices.length - 1][1];
        hl.price_at_headline = p0;
        hl.price_now = pN;
        if (p0) hl.move_pct = ((pN - p0) / p0) * 100;
        hl.cite = citations.length - 1;
      }
      await sleep(pace);
    }
  }

  // S7: verdicts + weighted score, with an honest coverage gate
  step(7, 'Score every position and aggregate the wallet score');
  const verdicts = top.map((h) => {
    const share = totalValue ? ((h.value_usd ?? 0) / totalValue) * 100 : null;
    const v = verdictFor(h, { portfolioSharePct: share });
    return {
      symbol: h.symbol || h.name || shortAddr(h.token_address),
      name: h.name,
      token_address: h.token_address,
      native: h.native,
      value_usd: h.value_usd,
      share_pct: share,
      balance: h.balance,
      price_usd: h.price_usd,
      price_change_24h: h.price_change_24h,
      liquidity_usd: h.liquidity_usd,
      gt_score: h.gt_score,
      mint_authority: h.mint_authority,
      freeze_authority: h.freeze_authority,
      authority_status: {
        known: h.native || (authKnown(h.mint_authority) && authKnown(h.freeze_authority)),
        mint: h.native ? 'not applicable' : !authKnown(h.mint_authority) ? 'unknown' : authActive(h.mint_authority) ? 'active' : 'revoked',
        freeze: h.native ? 'not applicable' : !authKnown(h.freeze_authority) ? 'unknown' : authActive(h.freeze_authority) ? 'active' : 'revoked',
      },
      realized_pnl_usd: h.realized_pnl_usd,
      unrealized_pnl_usd: h.unrealized_pnl_usd,
      top_pools: h.top_pools || [],
      image: h.image || null,
      coin_id: h.coin_id || null,
      ...v,
    };
  });

  // Coverage: only positions where every scoring input was actually observed can carry a clean pass.
  const scored = [], unscored = [];
  for (const v of verdicts) {
    if (v.native) { scored.push(v); continue; }
    const missing = [];
    if (v.authority_status.mint === 'unknown' || v.authority_status.freeze === 'unknown') missing.push('authority');
    if (v.liquidity_usd == null) missing.push('exit liquidity');
    if (v.gt_score == null) missing.push('GT Score');
    if (v.price_change_24h == null) missing.push('24h price change');
    v.missing_inputs = missing;
    if (missing.length) { v.verdict = v.points >= 40 ? 'INVESTIGATE' : v.points >= 15 ? 'WATCH' : 'UNKNOWN'; unscored.push({ symbol: v.symbol, value_usd: v.value_usd, missing }); }
    else scored.push(v);
  }
  const sumShare = (arr) => arr.reduce((s, v) => s + (v.value_usd ?? 0), 0);
  let wscore = null;
  if (scored.length) {
    const tot = sumShare(scored);
    wscore = tot > 0
      ? Math.round((scored.reduce((s, v) => s + v.points * ((v.value_usd ?? 0) / tot), 0)) * 10) / 10
      : Math.round(scored.reduce((s, v) => s + v.points, 0) / scored.length * 10) / 10;
  }
  const unscoredShare = totalValue > 0 ? Math.max(0, (totalValue - sumShare(scored)) / totalValue * 100) : 100;
  const checks_run = [...new Set(citations.filter((c) => !c.error).map((c) => c.step))];
  const checks_skipped = [];
  if (top.filter(h => !h.native).length > depthTokens.length) checks_skipped.push(`per-token checks cover ${depthTokens.length} of ${top.filter(h => !h.native).length} analyzed SPL positions`);
  if (holdings.length > top.length) checks_skipped.push(`${holdings.length - top.length} positions fall outside the top-${TOP_HOLDINGS} analysis budget`);
  if (unscored.length) checks_skipped.push(`${unscored.length} position${unscored.length > 1 ? 's' : ''} lack a required input and cannot be scored`);
  if (!coinIds.length) checks_skipped.push('no CoinGecko coin id for any holding, so news coverage was not checked');

  const level = verdicts.some(v => v.verdict === 'INVESTIGATE') ? 'high'
    : verdicts.some(v => v.verdict === 'WATCH') ? 'elevated'
    : wscore == null || unscoredShare > 0.1 ? 'unknown'
    : wscore >= 40 ? 'high'
    : wscore >= 15 ? 'elevated'
    : 'normal';
  const label = { high: 'HIGH RISK', elevated: 'ELEVATED', low: 'LOW', normal: 'NORMAL', unknown: 'UNKNOWN' }[level];

  // S8: cited brief
  step(8, 'Compile the cited brief');
  const brief = [];
  const B = (heading, text, cites = []) => brief.push({ heading, text, cites });
  const biggest = verdicts[0];
  B('Wallet position',
    `This wallet holds ${holdings.length} valued position${holdings.length === 1 ? '' : 's'} worth about ${fmtUsd(totalValue)}. ` +
    `The largest exposure is ${biggest.symbol} at ${fmtUsd(biggest.value_usd)}${biggest.share_pct != null ? ` (${biggest.share_pct.toFixed(1)}% of the portfolio)` : ''}.` +
    (top.find((h) => h.native) ? ` Native SOL held directly is worth ${fmtUsd(top.find((h) => h.native).value_usd)}; it is priced through wrapped SOL.` : ''),
    [bIdx]);

  const risky = verdicts.filter((v) => v.verdict === 'INVESTIGATE');
  const watch = verdicts.filter((v) => v.verdict === 'WATCH');
  const tokenInfoIdx = citeIdxFor('token_info');
  const poolsIdx = citeIdxFor('token_pools');
  if (risky.length) {
    B('Needs your attention',
      `${risky.length} position${risky.length > 1 ? 's' : ''} reached INVESTIGATE. ` +
      risky.slice(0, 4).map((v) => `${v.symbol}: ${v.reasons[0] || 'combined risk signals'}`).join('. ') + '.',
      [...tokenInfoIdx, ...poolsIdx]);
  } else if (watch.length) {
    B('Needs your attention',
      `Nothing crossed INVESTIGATE, but ${watch.length} position${watch.length > 1 ? 's sit' : ' sits'} in WATCH: ` +
      watch.slice(0, 4).map((v) => `${v.symbol} (${v.points} pts - ${v.reasons[0] || 'mixed signals'})`).join('; ') + '.',
      [...tokenInfoIdx, ...poolsIdx]);
  } else {
    B('Needs your attention',
      `No scored position crossed WATCH. Unknown inputs do not count as passed checks. Review the position table and coverage gaps before interpreting the score.`,
      [...tokenInfoIdx, ...poolsIdx]);
  }

  if (unscored.length) {
    B('What could not be checked',
      `${unscored.length} analyzed position${unscored.length > 1 ? 's carry' : ' carries'} ${fmtUsd(sumShare(unscored))} without every scoring input. ${unscoredShare.toFixed(1)}% of total value is unscored, including positions outside the analysis budget: ` +
      unscored.slice(0, 6).map((u) => `${u.symbol} (missing ${u.missing.join(', ')})`).join('; ') + '.',
      []);
  }

  const losers = verdicts.filter((v) => (v.realized_pnl_usd ?? 0) < -50 || (v.unrealized_pnl_usd ?? 0) < -50)
    .sort((a, b2) => (a.realized_pnl_usd ?? 1e9) - (b2.realized_pnl_usd ?? 1e9));
  if (losers.length) {
    B('Where the money went',
      `Biggest losses: ${losers.slice(0, 3).map((v) => `${v.symbol} ${v.realized_pnl_usd != null ? `${fmtUsd(v.realized_pnl_usd)} realized` : `${fmtUsd(v.unrealized_pnl_usd)} unrealized`}`).join(', ')}.`,
      citeIdxFor('wallet_pnl'));
  }

  if (coinIds.length && !headlines.length) {
    B('Coverage gap: headlines',
      `The CoinGecko news and insight feeds returned nothing tied to ${coinIds.join(', ')} in their latest pages. That is reported as a gap rather than filled with unrelated stories.`,
      citeIdxFor('news'));
  } else if (headlines.length) {
    const timed = headlines.filter((h) => h.move_pct != null).slice(0, MAX_HEADLINES_TIMED);
    B('Headlines touching holdings',
      headlines.length === 1 ? `One linked headline.` : `${headlines.length} linked headlines; the freshest ${timed.length || 0} carry a measured price move.`,
      citeIdxFor('news'));
  }

  if (walletTotals.realized_pnl_usd != null || walletTotals.unrealized_pnl_usd != null) {
    B('Lifetime PnL',
      `The API reports wallet totals of ${walletTotals.realized_pnl_usd != null ? `${fmtUsd(walletTotals.realized_pnl_usd)} realized` : 'no realized figure'} and ${walletTotals.unrealized_pnl_usd != null ? `${fmtUsd(walletTotals.unrealized_pnl_usd)} unrealized` : 'no unrealized figure'}. ` +
      `${verdicts.filter(v => !v.native && v.realized_pnl_usd == null && v.unrealized_pnl_usd == null).length} analyzed SPL positions have no individual PnL row; these totals do not fill those gaps.`,
      citeIdxFor('wallet_pnl'));
  }

  B('What the score means',
    `Wallet risk score ${wscore == null ? 'not computed' : `${wscore}/100`} - ${label}. ` +
    `It is value-weighted across the ${scored.length} scored position${scored.length === 1 ? '' : 's'}` +
    `${unscored.length ? `; ${unscored.length} unscored position${unscored.length > 1 ? 's are' : ' is'} excluded` : ''}. ` +
    `Inputs are mint/freeze authority, GT Score, exit liquidity against position size, price move, and concentration. ` +
    `This is Tail Watch's own model, not a CoinGecko field.`,
    []);

  const unknowns = [];
  for (const v of verdicts) {
    if (!v.native && v.gt_score == null) unknowns.push(`GT Score unknown for ${v.symbol}`);
    if (!v.native && v.liquidity_usd == null) unknowns.push(`exit liquidity unknown for ${v.symbol}`);
    if (!v.native && v.realized_pnl_usd == null && v.unrealized_pnl_usd == null) unknowns.push(`no PnL row for ${v.symbol}`);
  }
  if (coinIds.length && !headlines.length) unknowns.push(`no news or insight item matched ${coinIds.join(', ')} in the latest feed pages`);
  if (totalHoldingsReported != null && totalHoldingsReported > holdings.length) {
    unknowns.push(`the API returned the top ${holdings.length} valued holdings of ${totalHoldingsReported} reported; dust is not risk-scored`);
  }

  return {
    wallet,
    generated_at: new Date().toISOString(),
    elapsed_ms: Date.now() - started,
    methodology: {
      top_holdings: TOP_HOLDINGS,
      depth_holdings: DEPTH_HOLDINGS,
      headline_window: MAX_HEADLINES_TIMED,
      risk_points: RISK,
      thresholds: { investigate: 40, watch: 15 },
    },
    total_value_usd: totalValue,
    total_holdings_reported: totalHoldingsReported,
    holdings_n: holdings.length,
    steps,
    brief,
    verdicts,
    headlines,
    citations,
    overall: { score: wscore, verdict: label, level },
    coverage: {
      scored_positions: scored.length,
      unscored_positions: unscored.length,
      unscored_value_usd: Math.max(0, totalValue - sumShare(scored)),
      scored_share_pct: Math.round((100 - unscoredShare) * 10) / 10,
      unscored_share_pct: Math.round(unscoredShare * 10) / 10,
    },
    data_quality: {
      failed_calls: citations.filter((c) => c.error).map((c) => `${c.step}: ${c.error}`),
      unknowns: unknowns.slice(0, 14),
      checks_run: checks_run.sort(),
      checks_skipped,
      warnings,
    },
    pnl_totals: walletTotals,
  };
}

// Persist only observations with a successful, well-formed balances response.
export async function investigate(wallet, options = {}) {
  const result = await investigateCore(wallet, options);
  result.ai_brief = await createAiBrief(result, {
    // Fixture data never triggers a paid provider unless explicitly configured.
    env: options.aiEnv ?? (options.call ? {} : env()), fetch: options.aiFetch, timeoutMs: options.aiTimeoutMs,
  });
  result.elapsed_ms += result.ai_brief.elapsed_ms;
  if (options.persistSnapshots === false) return result;
  if (result.citations.some(c => c.step === 'balances' && c.error)) {
    result.delta = { baseline_at: null, changes: [], note: 'Comparison skipped because balances were unavailable. The previous observation was preserved.' };
    return result;
  }
  try {
    const previous = readSnapshot(wallet, options.snapshotDir);
    result.delta = compareSnapshots(previous, result);
    saveSnapshot(result, options.snapshotDir);
  } catch (e) {
    result.delta = { baseline_at: null, changes: [], note: 'Snapshot storage is unavailable; this result was not saved.' };
    result.data_quality.warnings = [...(result.data_quality.warnings || []), 'snapshot storage: ' + String(e.message || e)];
  }
  return result;
}

// ---------- http ----------
const json = (res, code, body) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

let activeRun = null;
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://local');
  if (u.pathname === '/api/health') return json(res, 200, { ok: true, service: 'tail-watch', at: new Date().toISOString() });
  if (u.pathname === '/api/investigate') {
    const wallet = (u.searchParams.get('wallet') || '').trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) {
      return json(res, 400, { error: 'That is not a valid Solana address. A Solana address is 32-44 base58 characters.' });
    }
    if (activeRun && activeRun.wallet !== wallet) return json(res, 429, { error: 'An investigation is already running. Retry shortly to stay within the shared API budget.' });
    const run = activeRun || { wallet, promise: investigate(wallet) };
    activeRun = run;
    try {
      return json(res, 200, await run.promise);
    } catch (e) {
      return json(res, 500, { error: 'The investigation crashed before it could finish: ' + String(e.message || e) });
    } finally {
      if (activeRun === run) activeRun = null;
    }
  }

  // static with a small MIME table and a path that cannot escape public/
  const PUB = path.join(DIR, 'public');
  const rel = u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname).replace(/^\/+/, '');
  const file = path.resolve(PUB, rel);
  if (!file.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end('forbidden'); }
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
  try {
    const body = fs.readFileSync(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
});

export { verdictFor, authKnown, authActive };
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url)
  server.listen(PORT, () => console.log(`tail-watch listening on :${PORT}`));
