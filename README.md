# Sounding

**See what moved. Check both sides of a trade.** Sounding watches Solana tokens and alerts you when they move. Review pool reserves and holder concentration, then check how much USDC you might get back before buying or quote an exit for tokens you already hold.

[Open Sounding](https://sounding-chi.vercel.app/) · [CoinGecko × Superteam Long Tail — Consumer Apps](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data)

Built by Caraxes Labs during Long Tail’s December 2026 build window. Sounding uses the same Solana/Vite stack as Preflight, but its Watchboard, alerts, market-data proxy, decision flow, and Open Watch interface were built for this entry.

## Try it

1. Open **Watchboard** and add a Solana mainnet mint or **Load sample watches**. No wallet needed.
2. Select **KLED → Read the sounding**. Compare its price history, reserves, top holders, and token checks. Select **Buying**, enter `100` USDC and choose **Check entry & exit**. Switch to **Selling** to quote `1000` KLED. On an eligible quote, **Check & open Jupiter** refreshes it before offering the pair link.
3. Open [UP’s Sounding ticket](https://sounding-chi.vercel.app/#/watch/7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas/ticket) for the refusal example. In the final production check, reported reserves were below Sounding’s minimum, so quote entry was locked and no Jupiter handoff appeared. Quotes and verdicts use live data and can change.
4. In **Watch settings**, set a price threshold, track an exact pool’s reserve change, watch for a top-10 concentration crossing, or compare the latest completed UTC day’s volume with the prior seven completed days. Enable browser push from the header bell.

| Watchboard | Trade review | Refusal | Alert settings |
| --- | --- | --- | --- |
| ![Production Watchboard and price change](docs/screenshots/watchboard.png) | ![KLED sell review with a fresh Jupiter handoff](docs/screenshots/decision-kled.png) | ![UP’s refusal with the reason shown](docs/screenshots/decision-up.png) | ![Watch settings with a dated price baseline](docs/screenshots/alert-settings.png) |

**Push verification:** Upstash QStash checks production every five minutes. An automatic 03:25 UTC run on Dec 11 delivered a controlled FARTCOIN alert to Windows with all Sounding tabs closed; the 03:30 run produced no duplicate. The alert included the observed move, latest price, and dated baseline. GitHub Actions remains available for manual checks.

## Run locally

Requires Node.js 24+ and pnpm 10. Copy [`.env.example`](.env.example) to `.env.local` at the repo root and set `COINGECKO_API_KEY` for Analyst access. Never commit that file or prefix the key with `VITE_`. Jupiter uses keyless quote-only access by default.

```sh
cd app
pnpm install --frozen-lockfile
pnpm dev
```

Vite serves the app and API middleware. Run `pnpm test`, `pnpm lint`, and `pnpm build` from `app/`. See [background push setup](docs/push-scheduler.md) for server configuration.

## How CoinGecko API is used

CoinGecko resolves Solana mints and provides USD prices, market cap, onchain price history, pool reserves, Analyst top-holder records, and token checks. These data drive the alert rules and the decision reading. Missing data stays unknown. Pool reserves are not executable depth; holder addresses aren’t necessarily distinct owners. The illustrative landing example does not enter the live Watchboard.

## How Solana is used

Every watch is keyed by a Solana mainnet mint. Pool and holder evidence comes from indexed Solana mainnet data. Buying compares two independent Jupiter quotes (USDC → token → USDC), using the exact quoted output for the return leg. This is not a simulation of the first trade’s effect on liquidity. Selling supplies an amount-specific token-to-USDC quote; a permitted handoff opens the pair only, without binding size, slippage, or execution price. Sounding does not connect a wallet, sign, or move funds. A verdict is not a safety guarantee.

Data by CoinGecko API.
