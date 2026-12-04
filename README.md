# Tail Watch

Solana wallet risk-change investigator. Built for **Long Tail: A Solana Hackathon** by Coingecko API and Superteam (https://superteam.fun/earn/hackathon/long-tail), track: **AI Agents**.

## What it does

Give it a Solana wallet address. Tail Watch:

1. Pulls the wallet's token holdings from the Coingecko on-chain API (balances + realized/unrealized PnL).
2. Ranks holdings by risk-change signals computed from Coingecko data: GT Score, mint/freeze authority, pool liquidity shifts, fresh news and insights per holding.
3. Runs a budgeted investigation loop: decides which holdings deserve deeper checks, then summarizes.
4. Returns a brief where **every number is cited** - each claim links to the exact API call and field that produced it.

Computed verdicts (SAFE / WATCH / INVESTIGATE) are Tail Watch's own calculations, not Coingecko fields.

## Status

- [ ] Scaffold (this commit, 2026-12-04 - build window day 4)
- [ ] Wallet holdings + risk signal extraction
- [ ] Investigation loop with cited tool calls
- [ ] Web UI
- [ ] Demo video

## How Coingecko API is used

To be filled as implemented (required by hackathon rules).

## How Solana is used

To be filled as implemented (required by hackathon rules).

## Setup

```bash
cp env.example .env   # fill COINGECKO_API_KEY etc. Never commit .env
```

## Attribution

Market and on-chain data from the [Coingecko API](https://www.coingecko.com/en/api).
