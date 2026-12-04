# Tail Watch: submission answers

Prepared for [Long Tail: A Solana Hackathon](https://superteam.fun/earn/hackathon/long-tail). Copy the answers below into the corresponding submission fields. **Andy submits manually (HUMAN_ONLY); this document does not submit or approve an entry.** The release brief records the deadline as **15 December 2026, 23:59 UTC**; check the event page when submitting.

## Project name

Tail Watch

## One-sentence pitch

Tail Watch turns a public Solana wallet address into a cited investigation of token risks and observed changes, with deterministic rules and an optional LLM evidence review.

## Track

**AI Agents (intended track).**

Deterministic CoinGecko orchestration gathers a bounded set of observations; an optional LLM reviews only that supplied evidence, ordering short findings and pending read-only questions. The model has no tools or independent execution, and the rules score remains deterministic. Official track eligibility and approval remain with the organizers.

## Public source repository

https://github.com/andsfx/tailwatch

## Live demo URL

https://andsfx.github.io/tailwatch/

This GitHub Pages demo automatically renders the real saved report generated at **2026-12-04 09:09:29.267 UTC**, including citations and the supplied-evidence AI review. It replays that dated report, without performing new API calls or accepting new wallet investigations. The repository README explains how to run the Node.js application with a suitable CoinGecko API key for new checks. The hosted page and MP4 do not depend on the worker or a tunnel.

## Demo video

**Video-host upload pending.** The [official track listing](https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data) requires a video on **YouTube, Loom or X**, viewable by anyone with the link. Andy must upload the MP4 and use the resulting hosted URL in the form. No accepted-host URL has been supplied yet.

MP4 preview for review and download:

https://andsfx.github.io/tailwatch/demo.mp4

GitHub MP4 download:

https://github.com/andsfx/tailwatch/raw/refs/heads/main/docs/demo.mp4

[Repository video](demo.mp4) · [Video QA record](evidence/video-qa.json) · [Public asset verification](evidence/public-assets.json)

Duration: **157.916667 seconds (2m 37.9s)**, within the three-minute limit. Format: **1920 x 1080 at 24 fps**, H.264 video and AAC stereo audio at 48 kHz. The rendered MP4 passed a complete FFmpeg decode.

The worker-rendered video combines section screenshots with English narration. It presents the real public report generated at `2026-12-04T09:09:29.267Z`, including the deterministic score, coverage, position checks, optional supplied-evidence review and source trace. It is a walkthrough of that dated capture, not a screencast of a new investigation. Browser playback is hosted on GitHub Pages; the GitHub repository link provides a download copy.

## Problem and intended users

A wallet balance alone does not show whether a token's mint or freeze authority is active, whether reported pool reserves are small relative to the position, or which inputs could not be checked. Holders and analysts also need to distinguish a new observation from a previous one without treating price changes as proof of trading. Tail Watch puts those checks, their limitations and their source calls into a single read-only investigation.

## What we built

A Node.js application that accepts a public Solana wallet address and produces a browser report plus JSON. It retrieves balances, checks token authorities and GT Score, summarizes returned top-pool reserves, retrieves PnL, joins linked headlines when available and computes transparent position verdicts and a value-weighted wallet score. It saves a compact comparison snapshot after successful balances and displays qualifying changes on subsequent checks.

The report includes an investigation trace, numbered source-call citations, failed calls, missing inputs and unscored portfolio value. A configured LLM can add qualitative findings, rationale, caveats and pending questions linked to supplied evidence gaps. A low score is shown alongside coverage; missing data is not turned into a clean check. The app neither connects a wallet nor signs or executes transactions.

## How CoinGecko API is used

CoinGecko is the sole market/onchain data source. Server-side requests use `https://pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header:

- Wallet balances and PnL: `/onchain/wallets/{wallet}/balances` and `/onchain/wallets/{wallet}/pnl`, both with `networks=solana`.
- Token metadata, GT Score and mint/freeze authority: `/onchain/networks/solana/tokens/{token}/info`, with no query parameters.
- Reported top-pool reserves: `/onchain/networks/solana/tokens/{token}?include=top_pools`.
- Related headlines: `/news?per_page=20` and `/insights?per_page=20`, matched locally by holding coin IDs.
- Price context when suitable dated headlines exist: `/coins/{coin_id}/market_chart/range` with USD and timestamp bounds.

Each logical call produces a citation containing its endpoint, parameters, requested fields, HTTP status, timing and error, with extracted evidence for applicable checks. The verdicts, weights and thresholds are Tail Watch's calculations, not CoinGecko-provided risk ratings.

## How Solana is used

The investigation requests Solana wallet holdings, uses Solana token addresses to obtain authority and pool evidence, and applies concentration and reserve checks to those positions. Native SOL remains distinct from an actual wrapped-SOL SPL holding even though wrapped SOL is used as its report token identifier. Native SOL skips SPL-only authority and pool checks. The project does not call Solana RPC, deploy a program or execute trades.

## Automated investigation and optional LLM review

After the user supplies an address, deterministic orchestration ranks eligible holdings by value, analyzes at most ten, performs deeper checks on at most eight non-native positions, matches at most six coin IDs against the latest news/insights pages and requests price context for at most three dated headlines. It computes the rules score and cited base brief before optional LLM review.

The LLM receives selected, sanitized observations and known gaps. It orders short qualitative findings and proposes read-only questions that remain **pending**. The API explicitly reports `execution.mode: supplied_evidence_only`, `independent_execution: false` and `model_selected_network_calls: false`. The model selects no network calls and does not execute follow-up questions. Scores, verdicts and snapshot comparison stay deterministic.

The LLM budget is **at most one request**, **no retry**, a **35-second deadline**, `max_tokens: 3500`, at most **22,000 characters** of serialized evidence JSON and a **24,000-byte** provider response body. The compact prompt requests exactly **one finding**, **one pending read-only question** and **one caveat**, with each prose field under 120 characters and total output under 1,200 characters. These are prompt targets; validation accepts 1-3 items per top-level list, applies separate per-field limits and rejects completion text over 12,000 characters. Validation also checks the schema, allowlisted citations, relevant source kinds and existing gap links; unsupported quantitative prose, trading actions and execution claims are rejected. This validates the review's structure and references, without independent verification of the observations.

`ai_brief.status` is explicit: `ok` for an accepted review, `disabled` when unconfigured, `unavailable` for invalid/incomplete configuration or absent successful evidence, `error` for provider/deadline failures, and `rejected` for input/output validation or budget failures. Each non-`ok` result includes a reason code and preserves the base report.

CoinGecko requests have separate bounded retries and per-attempt timeouts. The server shares an in-progress investigation for the same wallet and rejects a competing wallet temporarily to protect the shared request budget. Successful balance observations become comparison baselines; a balances failure preserves the previous baseline.

## What is distinctive about this implementation

The report combines position-level rules, source-call traceability, explicit coverage and consecutive-observation comparison in one workflow. Known risk can remain visible even when another input is missing. Wallet-level PnL totals do not fill absent token rows, and a token leaving the capped analyzed set is not labeled as a sale. These are implementation choices, not claims of superiority over other products.

## Rules, limits and honest interpretation

Position scores add fixed weights: active mint authority 40, freeze authority 30, very thin reported pool reserves 25, reserves below position size 12, low GT Score 15 or 23, large 24-hour decline 12, large rise 8, and concentration above 60% 10. Scores are capped at 100; WATCH starts at 15 and INVESTIGATE at 40. The README provides exact boundary conditions and the coverage gate.

The wallet average excludes incompletely scored SPL positions, while an observed WATCH or INVESTIGATE position can still raise the overall alert label. NORMAL is not a safety guarantee or a forecast. Returned pool reserves are a proxy rather than executable exit depth. News matching covers only the latest feed pages, and post-headline price movement does not establish causation. Observed value changes combine balance and price effects. This release is a read-only research tool, not financial advice.

## Evidence from the working demo

For public example wallet `cb4GFRgEitfu5qtxfRMiqzsaVPwgbD3HEor4cs2jFpn`, captured reports generated at **2026-12-04 07:56:52.531 UTC** and **07:57:06.975 UTC** each returned three positions, three scored positions, ten cited API calls and zero failed calls. Both reported score 0/100, NORMAL, and 100% scored value in that response, while explicitly retaining two missing SPL-token PnL rows. Server elapsed times were 14.924 and 14.239 seconds.

The second report used the first report's timestamp as its comparison baseline and showed no changes crossing the display thresholds. These dated observations do not guarantee future results, complete chain-wide coverage or a response time. Release browser checks reported zero page errors and no document overflow at desktop and 390px mobile width. The live UI fetches fresh data on request; it does not replay the captured evidence or synthetic test fixtures.

The latest public end-to-end capture used the live preview's **Investigate** button, returned HTTP 200 and saved [tailwatch-public-live.json](evidence/tailwatch-public-live.json):

| Field | Captured value |
|---|---|
| `generated_at` | `2026-12-04T09:09:29.267Z` |
| `delta.baseline_at` | `2026-12-04T09:01:44.950Z` |
| Rules score / verdict | **0/100, NORMAL** |
| Positions returned / scored | **3 / 3**, with **100%** scored value in this response |
| `ai_brief.status` | `ok` |
| `ai_brief.model` | `piwxy/deepseek-v4.1-flash:free` |
| CoinGecko citations / failed calls | **9 / 0** |
| Accepted output | **1 finding**, **1 pending read-only question**, **1 caveat** |
| AI review elapsed | **20,453 ms** |
| Total report elapsed | **33,560 ms**, including review |

This public response retained two missing SPL-token PnL rows and no comparison changes crossing the display thresholds. All **5 of 5 rendered AI citation links** resolved to source-call rows, referencing three distinct sources within the nine cited calls. The browser recorded zero page errors; its **390px** mobile viewport had a **390px** document scroll width.

Earlier worker-only LLM evidence generated at `2026-12-04T08:56:13.965Z` accepted two findings and two pending questions, with ten cited calls, zero failures and 25,212 ms total elapsed. That historical response is separate from the latest public capture and the current compact-prompt target.

As of 2026-12-04, the deployed service selects this free model through an existing gateway; credentials remain server-side. The application has no default provider. The public capture used supplied evidence only, with both execution flags `false` and its follow-up question still pending. Output validation and resolved citation links do not independently verify the interpretation or provider observations.

## Reproducing the project

Use Node.js 20+ and a CoinGecko Pro API key with the required endpoint access; the release environment uses an Analyst-plan key. Clone the public repository, copy `.env.example` to `.env`, set `COINGECKO_API_KEY` privately and run `npm start`. There are zero package dependencies and no frontend build step. Configuration, local HTTP endpoints, exact rules and failure behavior are documented in the [README](../README.md).

For optional review, set all three `TAILWATCH_LLM_BASE_URL`, `TAILWATCH_LLM_MODEL` and `TAILWATCH_LLM_API_KEY` in `.env` or export them in the process environment. The base URL is an OpenAI-compatible API root; Tail Watch appends `/chat/completions`. There is no default provider or fallback, and keys stay server-side. A separate `.env.ai` file is a deployed systemd `EnvironmentFile` convention only; the app natively reads `.env` and process environment values.

`npm test` exercises isolated synthetic regression fixtures; those fixtures are not market observations or demo data.

## Screenshot references

| Demo section | Repository release asset |
|---|---|
| Wallet summary | [summary.png](screenshots/summary.png) |
| Position checks | [positions.png](screenshots/positions.png) |
| Changes since previous check | [changes.png](screenshots/changes.png) |
| Source-call citations | [citations.png](screenshots/citations.png) |
| Optional AI evidence review | [ai-review.png](screenshots/ai-review.png) |
| Coverage and gaps | [coverage.png](screenshots/coverage.png) |
| Deterministic findings | [findings.png](screenshots/findings.png) |
| Investigation trace | [trace.png](screenshots/trace.png) |
| Mobile summary at 390px | [mobile.png](screenshots/mobile.png) |

All nine section screenshots are included in the [full section gallery](SCREENSHOTS.md). The [README](../README.md#screenshots) embeds four highlights. They document the public report generated at `2026-12-04T09:09:29.267Z`; a later live request can differ.

## Team and X handles - HUMAN REQUIRED

**HUMAN REQUIRED - Andy must enter the confirmed team member names, roles and X handles in the submission form. No X handle has been inferred from the GitHub username.**

Submitter: Andy. Any additional team members and their details must be supplied by Andy.

## Distinction from the other Long Tail project

Tail Watch is a wallet-centered investigation and comparison tool intended for the AI Agents track. The separate [Liquidity Lifespan](https://github.com/andsfx/liquidity-lifespan) entry is an Analytics, Data & Media project about sampled pool liquidity observations. They have separate repositories, pitches, workflows and methodology; Tail Watch does not claim to estimate pool survival.

## Final human handoff

The MP4 and section screenshots are included. Andy must upload the MP4 to YouTube, Loom or X with link access, enter that hosted video URL and the confirmed team/X details, review the answers and media, check the live links at submission time, and submit manually through the official event page. Video-host publication and form submission remain pending. No entry has been submitted or approved by this package.

Market and onchain data attribution: [CoinGecko API](https://www.coingecko.com/en/api).
