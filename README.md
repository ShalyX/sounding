# Sounding

**See what moved. Check what you could actually get.** Sounding is a personal watchlist for Solana tokens. Set the changes you care about, then compare the move with pool reserves, holder concentration, and a sell quote at your size. If the quote or evidence fails Sounding’s rules, it explains why and does not offer a Jupiter handoff.

[Open Sounding](https://sounding-chi.vercel.app/) · [CoinGecko × Superteam Long Tail — Consumer Apps](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data)

Built by Caraxes Labs during Long Tail’s December 2026 build window. Sounding uses the same Solana/Vite stack as Preflight, but its Watchboard, alerts, market-data proxy, decision flow, and Open Watch interface were built for this entry.

## Try it

1. Open **Watchboard** and add a Solana mainnet mint or **Load sample watches**. No wallet needed.
2. Select **KLED → Read the sounding**. Compare its price history, reserves, top holders, and token checks. In **Trade review**, get a sell quote for `1000` KLED. On an eligible quote, **Check & open Jupiter** refreshes it before offering the pair link.
3. Try `1000` **ACT** for the refusal case. In production QA, ACT exceeded Sounding’s top-10 account concentration ceiling and no Jupiter link appeared. Quotes and verdicts use live data and can change.
4. In **Watch settings**, set a price threshold, track an exact pool’s reserve change, watch for a top-10 concentration crossing, or compare the latest completed UTC day’s volume with the prior seven completed days. Enable browser push from the header bell.

| Watchboard | Trade review | Alert settings |
| --- | --- | --- |
| ![Production Watchboard and price change](docs/screenshots/watchboard.png) | ![KLED sell review with a fresh Jupiter handoff](docs/screenshots/decision-kled.png) | ![Production Watch settings with price and non-price rules](docs/screenshots/alert-settings.png) |

**Push verification:** A [manually triggered production check](https://github.com/ShalyX/sounding/actions/runs/48407987814) delivered a pool-reserve, holder-concentration, and volume alert to Chrome with the app tab closed. Rechecking sent no duplicates. Upstash QStash now calls the production checker every five minutes: consecutive automatic requests returned HTTP 200 at 02:35 and 02:40 UTC on Dec 11. GitHub Actions remains available for manual checks.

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

Every watch is keyed by a Solana mainnet mint. Pool and holder evidence comes from indexed Solana mainnet data. Jupiter supplies an amount-specific sell-to-USDC quote; a permitted handoff opens the pair only, without binding size, slippage, or execution price. Sounding does not connect a wallet, sign, or move funds. A verdict is not a safety guarantee.

Data by CoinGecko API.
