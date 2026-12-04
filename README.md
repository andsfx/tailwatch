# Tail Watch

Tail Watch turns a public Solana wallet address into a cited investigation of token risks and observed changes, with deterministic rules and an optional LLM evidence review.

Built for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail) by CoinGecko API and Superteam. Intended track: **AI Agents**. Deterministic CoinGecko orchestration gathers observations; the optional LLM orders short findings and pending read-only questions using only that supplied evidence. The rules score and verdicts stay deterministic.

[Public repository](https://github.com/andsfx/tailwatch) · [Live preview](https://leasing-pumps-memo-certain.trycloudflare.com/tailwatch/) · [Watch demo (2m 37.9s)](https://leasing-pumps-memo-certain.trycloudflare.com/longtail-media/tailwatch-demo.mp4) · [Submission answers](docs/SUBMISSION.md)

The preview and browser playback use a temporary Cloudflare quick tunnel. Its origin can change after a restart; retain the trailing `/tailwatch/` path for the app. The recorded demo also has a [GitHub MP4 download](https://github.com/andsfx/tailwatch/raw/refs/heads/main/docs/demo.mp4).

## What you can investigate

- Balances, portfolio concentration and 24-hour price moves for the returned wallet holdings.
- Mint/freeze authority, GT Score and reported top-pool reserves for a bounded set of SPL positions.
- API-reported wallet PnL, without filling missing token PnL rows from wallet totals.
- Headlines linked by CoinGecko coin ID and, when available, price samples following a headline.
- Changes against the previous saved observation, with thresholds that suppress small movements.
- A source-call trace, missing inputs, failed calls and the share of portfolio value that could be scored.
- An optional LLM review with ordered findings, citation references, caveats and pending read-only questions linked to supplied evidence gaps.

The interface is read-only with respect to the chain: no wallet connection, signing, Solana RPC calls or trade execution. Investigations do write local comparison snapshots.

## Quick start

**Requirements:** Node.js **20+** and a CoinGecko Pro API key with access to the wallet, onchain, news and insights endpoints used below. The release environment uses an Analyst-plan key. There are zero package dependencies and no frontend build step.

```bash
git clone https://github.com/andsfx/tailwatch.git
cd tailwatch
cp env.example .env
```

Set `COINGECKO_API_KEY` privately in `.env`, using an unquoted `KEY=value` entry, then start:

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000). Do not commit `.env` or snapshot data.

### Configuration

| Variable | Default | Where it is read |
|---|---|---|
| `COINGECKO_API_KEY` | No key | Process environment, then the repository `.env` file; sent only in the `x-cg-pro-api-key` header. |
| `TAILWATCH_LLM_BASE_URL` | No provider | Optional; process environment, then `.env`. OpenAI-compatible API root; the app appends `/chat/completions`. |
| `TAILWATCH_LLM_MODEL` | No model | Optional; process environment, then `.env`. Provider model identifier. |
| `TAILWATCH_LLM_API_KEY` | No key | Optional; process environment, then `.env`. Sent server-side in the provider's Bearer authorization header. |
| `PORT` | `3000` | Process environment at startup. Export it or prefix the start command; a `PORT` line in `.env` is not applied by this server. |
| `TAILWATCH_DATA_DIR` | `.tailwatch/` beside `server.mjs` | Process environment; overrides comparison snapshot storage. |

For example, `PORT=3002 npm start` changes the listening port. There is no configurable `HOST` option; the server calls Node's `listen(PORT)` without a host argument.

Set all three `TAILWATCH_LLM_*` values to enable review, either as unquoted entries in `.env` or as exported process environment variables. There is no default provider or fallback. Keep both API keys server-side. A separate `.env.ai` file is only a deployed systemd `EnvironmentFile` convention; the application itself reads `.env` and the process environment.

## Recorded demo

[Watch the demo](https://leasing-pumps-memo-certain.trycloudflare.com/longtail-media/tailwatch-demo.mp4) · [Repository MP4](docs/demo.mp4) · [Video QA record](docs/evidence/video-qa.json)

**2m 37.9s** (157.916667 seconds), within the three-minute limit. The MP4 is 1920 x 1080 at 24 fps, with H.264 video and AAC stereo audio at 48 kHz; a complete FFmpeg decode passed.

The video combines section screenshots with English narration, rendered on the worker. It presents the real public report generated at `2026-12-04T09:09:29.267Z`: the deterministic score and coverage, position checks, comparison, optional supplied-evidence review and source trace. It is a walkthrough of that dated capture, not a screencast of a new investigation. The review has no tools or independent execution; its follow-up question remains pending.

## Demo walkthrough

1. Open the preview or your local server. Paste the public example wallet `cb4GFRgEitfu5qtxfRMiqzsaVPwgbD3HEor4cs2jFpn`, or select **sample: whale**, then **Investigate**. This address is public example data, not a request for wallet credentials.
2. Read the score alongside **Scored positions**, **Unscored value**, API call status and the report timestamp. The finding text links to source-call rows.
3. Inspect **Positions · value-weighted verdicts** and **Coverage and gaps**. Native SOL and wrapped SOL are separate positions; missing values remain `n/a` or unknown.
4. Run the same wallet again. **Changes since previous check** identifies the saved baseline, qualifying field changes, portfolio-value change and score change. A first check has no baseline; an unchanged repeat can legitimately have no displayed changes.
5. Inspect **AI investigative review**. When enabled and accepted, it shows the model, ordered findings, rationale, caveats and citation links. Follow-up questions are marked **pending** and have not been executed. When review is disabled or fails, its status and reason appear alongside the base report.
6. Inspect **Investigation trace** and **Citations**. In the JSON response, each citation also records the requested fields and any extracted evidence. A failed or skipped check must not be interpreted as a pass.

The latest public end-to-end capture below took 33.560 seconds, including 20.453 seconds for the optional review. Earlier base reports are dated separately. Latency varies with upstream requests, retries and plan limits. The optional review has its own 35-second deadline; the UI has a 180-second request timeout.

## How CoinGecko and Solana are used

CoinGecko is the sole market/onchain data provider. The server calls `https://pro-api.coingecko.com/api/v3`, authenticating server-side with `x-cg-pro-api-key`. Paths below are relative to that base.

| GET endpoint | Parameters and role |
|---|---|
| `/onchain/wallets/{wallet}/balances` | `networks=solana`; token addresses, balances, values, 24-hour changes and reported wallet totals. |
| `/onchain/networks/solana/tokens/{token}/info` | No query parameters (`{}` in the client); GT Score, mint/freeze authority, coin ID and image metadata. Do **not** add `include=top_pools` to this endpoint. |
| `/onchain/networks/solana/tokens/{token}` | `include=top_pools`; sums usable `reserve_in_usd` values from returned included pools. |
| `/onchain/wallets/{wallet}/pnl` | `networks=solana`; token PnL rows and separately reported wallet totals. |
| `/news` | `per_page=20`; locally matches the latest returned page to selected holding coin IDs. |
| `/insights` | `per_page=20`; locally matches the latest returned page to selected holding coin IDs. |
| `/coins/{coin_id}/market_chart/range` | `vs_currency=usd`, `from`, `to`; available price samples after a matched headline's timestamp. |

Solana determines the wallet/network, SPL token addresses, authority checks and pool relationships. Native SOL is recognized by `11111111111111111111111111111111`; its report token identifier is mapped to wrapped SOL (`So11111111111111111111111111111111111111112`) while retaining `native: true`. Native SOL skips SPL authority and pool checks. An actual wrapped-SOL holding remains a non-native SPL position and receives those checks.

Reported pool reserves are an exit-liquidity **proxy**, not a route quote, executable depth or slippage estimate. A post-headline price comparison uses available samples, not an exact event-time price, and does not establish that the headline caused the move.

## Investigation budget and coverage

The pipeline loads balances, checks token information and pools, retrieves PnL, optionally joins headlines and price samples, applies rules, and compiles a cited base brief. Collection, branching, scoring and the base brief are deterministic. The optional LLM review runs afterward with a separate budget.

| Limit | Current behavior |
|---|---|
| Eligible holdings | Returned rows with an address; non-native rows must have value **greater than USD 0.50**. Native SOL is retained even below that amount. |
| Analyzed positions | Top **10** eligible holdings by reported USD value; no extra balances pages are requested. |
| Deep checks | Up to **8 non-native positions** from that top-ten set, each receiving token-info and top-pool calls. |
| Headline coverage | Up to **6 unique coin IDs**, one latest page of 20 items per feed; unmatched or unavailable coverage is reported. |
| Price anchors | Up to **3** matched, dated headlines; future/invalid timestamps are skipped. |
| API pacing/retries | 2.2-second pauses after each token-info, pool and price-anchor call; 20-second timeout per attempt, at most 3 attempts. HTTP 429/5xx and transport failures can retry. |
| Shared server budget | One investigation at a time. Concurrent requests for the same wallet share the run; a different wallet receives HTTP 429 until it finishes. |

The maximum is 23 logical cited CoinGecko calls with all optional data branches used; retry attempts are not separate citation rows. This call-count/depth budget does not impose a hard deadline on the whole investigation. A configured LLM review adds at most one provider request with its own deadline.

A non-native position is fully scored only when mint/freeze status, GT Score, pool reserves and 24-hour price change are known. Native SOL is included without the SPL-only checks. Unscored positions are excluded from the weighted average, but observed risk signals can still raise their position verdict. Missing PnL and missing headlines are disclosed separately and do not themselves prevent a score.

The reported scored-value share uses the API wallet total when available, so positions outside the analysis budget can leave value unscored. A 100% share in a captured response is not proof of complete chain-wide holdings coverage. Review reported total holdings, filtered dust and skipped checks.

## Optional LLM evidence review

`agent.mjs` sends a sanitized, bounded selection of the collected observations and known evidence gaps to the configured provider. The model orders short qualitative findings, explains their priority and uncertainty, and proposes pending read-only questions. Scores, verdicts and the snapshot comparison remain separate deterministic outputs.

The review reports `execution.mode: supplied_evidence_only`, `independent_execution: false` and `model_selected_network_calls: false`. It has no tool access, selects no network calls and does not execute its follow-up questions.

Output checks enforce the JSON schema, allowlisted citation IDs, source kinds appropriate to each finding, and links from questions to existing gaps. Unsupported quantitative prose, trading actions and execution claims are rejected. These checks validate structure and references; they do not independently verify provider observations.

| LLM limit | Current behavior |
|---|---|
| Requests | At most **1** per investigation; **no retry**. |
| Review deadline | **35 seconds** for the provider request and validation. |
| Completion budget | `max_tokens: 3500`. |
| Compact prompt | Requests exactly **one finding**, **one pending read-only question** and **one caveat**; each prose field under 120 characters and total output under 1,200 characters. |
| Output validation | Accepts 1-3 items per top-level list, applies separate per-field limits and rejects completion text over **12,000 characters**; the compact prompt targets are not hard schema limits. |
| Evidence input | At most **22,000 characters** of serialized sanitized evidence JSON. |
| Provider response | At most **24,000 bytes** for the response body. |

The JSON response exposes `ai_brief.status` and a reason code when review is not accepted:

| Status | Meaning |
|---|---|
| `ok` | The configured provider returned a review that passed the output checks. |
| `disabled` | All LLM settings are absent. |
| `unavailable` | Configuration is incomplete/invalid, or no successful cited observation is available. |
| `error` | The provider request failed or exceeded the deadline. |
| `rejected` | Input, output, citation, gap-link or size checks failed. |

Every non-`ok` outcome preserves the base report, score and verdicts. No substitute AI findings are generated.

## Rules and interpretation

These points, thresholds, verdicts and prose are **Tail Watch calculations**, not CoinGecko fields or validated loss probabilities.

| Observed condition | Points |
|---|---:|
| Active mint authority | 40 |
| Active freeze authority | 30 |
| Reported top-pool reserves / position value < 0.10 | 25 |
| Otherwise, that ratio < 1.00 | 12 |
| GT Score < 15 | 23 total |
| Otherwise, GT Score < 30 | 15 |
| 24-hour price change ≤ −30% | 12 |
| Otherwise, 24-hour price change ≥ +300% | 8 |
| Position share > 60% of reported/fallback portfolio value | 10 |

The position sum is capped at 100: **INVESTIGATE** at 40+, **WATCH** at 15+, otherwise **OK** when required inputs are present. Missing required inputs change a low-signal SPL verdict to **UNKNOWN**; known WATCH/INVESTIGATE signals remain visible. Authority values `no`, `none` (case-insensitive), or `false` mean revoked; absent/empty values mean unknown.

The wallet score is the USD-value-weighted average across fully scored positions, rounded to one decimal. Any position marked INVESTIGATE makes the overall label **HIGH RISK**; otherwise any WATCH makes it **ELEVATED**, even when that position is excluded from the average. With no such alerts, a missing score or more than 0.1% unscored value produces **UNKNOWN**; otherwise the average thresholds determine the label, with **NORMAL** below 15. A successful empty holdings response is **EMPTY**; failed/malformed balances are **UNKNOWN**, not empty.

NORMAL means no implemented rule crossed its threshold within the reported coverage. It is not a safety certification, forecast, audit of a token contract or investment recommendation.

### Changes since the previous check

`snapshots.mjs` atomically saves a compact per-wallet observation after a successful, well-formed balances response. Other checks may still be incomplete. A failed balances request preserves the previous baseline; storage failures appear as warnings. The saved file contains the wallet, timestamp, totals, overall result and analyzed verdict rows, rather than a full raw-API archive.

Comparisons keep native and wrapped SOL distinct and display:

- Verdict and authority changes when both compared values exist.
- Position-value or pool-reserve changes of at least USD 1 and at least 5% when the prior value is nonzero; from a zero baseline, the USD 1 condition applies without a percentage.
- GT Score changes of at least 5 points.
- Entries into, or removals from, the capped analyzed set.

Portfolio-value changes combine price and balance effects. A removal from the top-ten analyzed set does not prove a sale. A verdict change can also reflect newly available data rather than a change in underlying risk.

## Local HTTP API

| Route | Response |
|---|---|
| `GET /` | Browser interface from `public/index.html`. |
| `GET /api/health` | Process liveness, service name and server timestamp; does not test CoinGecko access. |
| `GET /api/investigate?wallet={base58}` | Fresh JSON investigation with `overall`, `coverage`, `data_quality`, `verdicts`, `brief`, optional review status/output in `ai_brief`, `headlines`, `citations`, `methodology` and comparison `delta` where applicable. |

Example, with the server already running:

```bash
curl --fail-with-body 'http://localhost:3000/api/investigate?wallet=cb4GFRgEitfu5qtxfRMiqzsaVPwgbD3HEor4cs2jFpn'
```

Invalid address format returns HTTP 400 with an `error` message. A different wallet while a run is active returns 429; retry after that run finishes. An uncaught investigation error returns 500. Upstream API failures can instead return HTTP 200 with `UNKNOWN`, failed citations or partial coverage: inspect the response content as well as HTTP status. Address validation checks 32–44 base58 characters, not full public-key decoding.

## Dated release evidence

Captured live JSON reports for the public example wallet, reviewed for this release:

| Report generated at (UTC) | Positions returned / scored | Cited calls / failed calls | Overall | Server elapsed |
|---|---:|---:|---|---:|
| 2026-12-04 07:56:52.531 | 3 / 3 | 10 / 0 | 0/100, NORMAL | 14.924 s |
| 2026-12-04 07:57:06.975 | 3 / 3 | 10 / 0 | 0/100, NORMAL | 14.239 s |

Both reported 100% scored value for the returned portfolio while explicitly retaining **two missing SPL-token PnL rows**. The second report compared with the first report's timestamp and had no changes crossing the display thresholds. These are observations of a particular response, not a general wallet-safety or performance claim. Release browser checks reported zero page errors and no document overflow on desktop and at 390px mobile width; this does not establish future uptime.

The latest public end-to-end capture used the live preview's **Investigate** button and received HTTP 200. Its saved response is [tailwatch-public-live.json](docs/evidence/tailwatch-public-live.json):

| Field | Captured value |
|---|---|
| `generated_at` | `2026-12-04T09:09:29.267Z` |
| `delta.baseline_at` | `2026-12-04T09:01:44.950Z` |
| Rules score / verdict | **0/100, NORMAL** |
| Positions returned / scored | **3 / 3**, with **100%** scored value in this response |
| `ai_brief.status` | `ok` |
| `ai_brief.model` | `piwxy/deepseek-v4.1-flash:free` |
| CoinGecko cited calls / failed calls | **9 / 0** |
| Accepted review | **1 finding**, **1 pending read-only question**, **1 caveat** |
| `ai_brief.elapsed_ms` | **20,453 ms** |
| Report `elapsed_ms` | **33,560 ms**, including review |

The public capture still disclosed two missing SPL-token PnL rows and no comparison changes crossing the display thresholds. All **5 of 5 rendered AI citation links** resolved to source-call rows; these are repeated links to three distinct sources within the nine cited calls. The browser captured zero page errors. At a **390px** mobile viewport, document scroll width was also **390px**.

Earlier worker-only LLM evidence generated at `2026-12-04T08:56:13.965Z` accepted two findings and two pending questions, with ten cited calls, zero failed calls and 25,212 ms total elapsed. That historical response is separate from the latest public capture and the current compact-prompt target.

As of 2026-12-04, the deployed service uses this free model through an existing gateway, with credentials kept server-side. This model selection is deployment configuration; the application has no default provider. The public review used supplied evidence only, both execution flags were `false`, and its question remained pending. An accepted review and working citation links do not independently verify the model's interpretation or the provider's observations.

The browser requests new data when **Investigate** is pressed. It does not preload these captured reports or synthetic test fixtures.

## Screenshots

All nine release section screenshots are included below. They document the public report generated at `2026-12-04T09:09:29.267Z`; a later live request can return different observations.

### 1. Wallet summary

![Tail Watch score, portfolio summary and investigation coverage](docs/screenshots/summary.png)

Read the score together with scored positions, unscored value, report time and API status.

### 2. Position-level checks

![Tail Watch positions with value, price move, pool reserves, GT Score, authorities and verdict](docs/screenshots/positions.png)

Native SOL and SPL positions have different applicable checks; unknown inputs remain visible.

### 3. Observed changes

![Tail Watch comparison against the previous successful balance observation](docs/screenshots/changes.png)

The baseline and display thresholds matter; no qualifying changes is a valid result.

### 4. Source-call citations

![Tail Watch CoinGecko API citation rows](docs/screenshots/citations.png)

Citations identify requested endpoints and parameters; the JSON additionally exposes fields, errors and available extracted evidence.

### 5. Optional AI evidence review

![Tail Watch optional AI review with cited findings, caveats and pending follow-up questions](docs/screenshots/ai-review.png)

The review uses supplied evidence only. Citation checks and pending questions do not imply independent execution.

### 6. Coverage and gaps

![Tail Watch scored coverage, missing PnL rows and data gaps](docs/screenshots/coverage.png)

Scored value and missing position PnL describe different coverage limits.

### 7. Deterministic findings

![Tail Watch deterministic base findings with source-call links](docs/screenshots/findings.png)

The base brief is generated by deterministic orchestration and remains separate from the optional AI review.

### 8. Investigation trace

![Tail Watch timestamped deterministic investigation trace from holdings retrieval to the cited brief](docs/screenshots/trace.png)

The trace records the base pipeline's steps and timestamps; it does not show autonomous model execution.

### 9. Mobile summary

![Tail Watch wallet summary in the 390px mobile capture](docs/screenshots/mobile.png)

The captured 390px viewport also had a 390px document scroll width.

## Source, verification and attribution

`server.mjs` contains the HTTP server, CoinGecko client, investigation orchestration and rules; `agent.mjs` handles optional LLM evidence selection, request limits and output validation; `snapshots.mjs` handles comparison storage; `public/index.html` renders the report. `tests/investigate.test.mjs` covers authority states, score weighting, missing/failed data, PnL gaps and snapshot behavior with isolated **synthetic** fixtures.

```bash
npm test
```

Fixture tests use isolated synthetic data and are not demonstration market results. Live evidence captures and test execution are separate verification steps.

Market and onchain data: [CoinGecko API](https://www.coingecko.com/en/api). Data availability depends on the upstream plan, responses and coverage. This read-only research tool is not financial advice. Code is available under the [MIT License](LICENSE).
