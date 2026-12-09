# Sounding

**See what moved.** Sounding is a read-only watchlist for Solana tokens. Add a mint, set a threshold, and compare a fresh price with your baseline. Inspect pool reserves and top-holder concentration without leaving the watchlist.

[Open Sounding](https://sounding-chi.vercel.app/)

Built by Caraxes Labs for CoinGecko × Superteam Long Tail, Consumer Apps, during its December 2026 build window. The watch and alert flows, evidence view, proxy, and visual identity are original to Sounding. No trading, wallet connection, or signing.

## Try it

1. Open **Watchboard** and add a Solana mint or load the sample watches.
2. Set a threshold in **Watch settings**. The visible Watchboard checks roughly every minute; **Refresh prices** checks on demand.
3. Open **Inspect pools and holders** for the mainnet readings. Reserves are not executable trade depth; holder addresses aren’t necessarily distinct owners.
4. Use the header bell for opt-in browser push. Closed-tab alerts require server-side push configuration, persistent storage, and a scheduler.

| Watchboard | Change | Evidence |
| --- | --- | --- |
| ![Watchboard](study/product-redesign/workspace-1440.png) | ![Price change](study/product-redesign/workspace-change-390.png) | ![Pools and holders](study/product-redesign/workspace-evidence-390.png) |

## Run locally

Requires Node.js 24+ and pnpm 10. Copy `.env.example` to `.env.local` at the repo root and set `COINGECKO_API_KEY` for Analyst access. Never commit that file or prefix the key with `VITE_`.

```sh
cd app
pnpm install --frozen-lockfile
pnpm dev
```

Vite serves the app and API middleware. Run `pnpm test`, `pnpm lint`, and `pnpm build` from `app/`. See [background push setup](docs/push-scheduler.md) for server configuration.

## How CoinGecko API is used

CoinGecko resolves Solana mint addresses, provides USD quotes for changes and threshold checks, and supplies ranked pools, reported reserves, and Analyst top-holder records. Missing values are shown as unavailable. The illustrative landing example never enters the live watchlist.

## How Solana is used

Every watch is keyed by a Solana mainnet mint. Pool and holder evidence comes from indexed Solana mainnet data.

Data by CoinGecko API.
