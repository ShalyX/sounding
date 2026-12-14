# Sounding

**Get an alert when a Solana token moves. See what changed before you act.**

[Open Watchboard](https://sounding-chi.vercel.app/#/watch) · [Check KLED now](https://sounding-chi.vercel.app/#/watch/1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm/ticket) · [Judge walkthrough](docs/judge-walkthrough.md)

A token on your watchlist just crossed your price threshold. You’re considering buying 100 USDC worth. If you changed your mind straight away, how much could you get back?

In one live KLED check, Jupiter quoted **8,017.77 KLED for 100 USDC**. Quoting that amount back into USDC returned an estimate of **98.80 USDC**. You can see that difference before connecting a wallet or spending anything.

![Sounding shows a 1.20% round-trip difference on a 100 USDC KLED quote](docs/screenshots/kled-buy.png)

*December 12, 2026. Two separate Jupiter quotes, not a trade. The first swap could change the second price. Network fees excluded.*

## Try it without a wallet

1. Open [Watchboard](https://sounding-chi.vercel.app/#/watch) and choose **Load sample watches**. These are real tokens with live prices. Sounding saves the first available price as your baseline. On a phone, tap **← Watchlist** if a different token opens first.
2. Select **KLED → Read the sounding**. Look at the reason beneath the token name. In the capture below, Sounding couldn’t verify whether the token restricted selling. You can leave it on watch without requesting a quote.
3. To try the example, choose **Buying**, enter `100` USDC and press **Check entry & exit**. Already holding KLED? Choose **Selling**, enter `1000` KLED and press **Get exit quote**. Live prices and eligibility can change.

| [KLED: a check was unavailable](https://sounding-chi.vercel.app/#/watch/1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm/ticket) | [UP: reported reserves fell below the minimum](https://sounding-chi.vercel.app/#/watch/7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas/ticket) |
| --- | --- |
| ![KLED Thin, honeypot check unavailable](docs/screenshots/kled-reading.png) | ![UP Refuse, reported reserves below minimum](docs/screenshots/up-reading.png) |

[Data provided by CoinGecko](https://coingecko.com/en/api). These December 12 readings show how Sounding handles uncertainty. **Thin** flags a caution. **Refuse** blocks both quote paths. **Deep** means the available checks met Sounding’s criteria, not that the token is safe.

## How Sounding classifies tokens

CoinGecko supplies the data. **Sounding sets the rules.** A price alert tells you when to look. The reading describes current conditions, not why the price moved or whether to buy.

A single **Refuse** condition blocks both quote options. Otherwise, a caution or an unknown check gives **Thin**. With no warnings, the reading is **Deep**. If no screening evidence is usable, the app shows **Token evidence unavailable** instead of a rating and disables quotes. You can keep watching in every case.

| Check | No warning | Thin | Refuse |
|---|---|---|---|
| Combined reserves in reported pools | ≥ $100,000 | $10,000 to below $100,000 | Below $10,000 or no pools |
| Largest reported reserve | ≥ $50,000 | $5,000 to below $50,000 | Below $5,000 |
| Top 10 non-pool accounts, share of total supply | Below 50% | 50% to below 80%, or incomplete coverage | ≥ 80% with complete coverage |
| Oldest known pool among those returned | ≥ 24 hours | Under 24 hours or unknown | Age alone never blocks |
| Mint and freeze authorities | Both disabled | Unknown | Either enabled |
| Honeypot or transfer fee/hook risk | Neither detected | Unknown | Either flagged |

These are conservative product choices, not validated safety boundaries. Reserves are not guaranteed trading depth. We exclude identified pools, burn addresses and exchange wallets, but an unlabeled account could still be a vault. Ten accounts need not mean ten different owners. Personal alert settings do not change these rules.

### A token reading is not a quote

**Buying** compares two independent Jupiter estimates. **Selling** checks your amount separately. Even a Deep token can fail a sell check. For example, adverse price impact above 1% triggers a caution and **10% or more** blocks the handoff. A sale worth over 1% of the largest reported reserve triggers a caution; **over 10%** blocks it. These boundaries differ at exactly 10%.

A sell handoff also requires a valid route, a fresh quote (60 seconds by default) and a qualifying minimum return. Sounding rechecks before opening the pair on Jupiter. It never signs a transaction. [Read the policy](api/_lib/decisionPolicy.ts) or [try the examples](docs/judge-walkthrough.md#compare-two-token-readings).

## Let Sounding watch for you

Open **Watch settings** to change the default ±5% price threshold. Changing the threshold keeps your baseline. **Reset baseline** replaces it with the latest available price. You can also track changes in a specific pool’s reserves, holder concentration or daily trading volume.

Use the bell to **Turn on alerts** and allow browser notifications. Sounding checks every five minutes and can send Web Push with the tab closed. A move that reverses between checks can go unnoticed. No Sounding account required.

<details>
<summary>See the baseline and alert settings</summary>

![KLED watch showing the saved baseline, timestamp and price threshold](docs/screenshots/kled-watch.png)

[Data provided by CoinGecko](https://coingecko.com/en/api)

</details>

## How CoinGecko API is used

CoinGecko resolves each token address and supplies the prices Sounding compares against your baseline. On the reading screen, CoinGecko’s onchain data shows price history, reported pool reserves, token checks and the share of total supply held by the top ten eligible accounts. Sounding excludes identified pool, burn and exchange accounts. Unlabeled accounts can remain, and one owner can control several accounts.

## How Solana is used

Sounding tracks Solana mainnet tokens by mint address, so two tokens with the same ticker stay separate. It reads indexed Solana pool and holder data. Pool reserves alone can’t tell you what you’d receive at your size.

For a buy check, Sounding passes the exact token output of the first Jupiter quote into the return quote. For an eligible sale, **Check & open Jupiter** rechecks the quote before opening the pair. The link locks neither the price nor the amount. Sounding never connects to a wallet, signs a transaction or moves funds.

## Run locally

Requires Node.js 24+ and pnpm 10. Copy [`.env.example`](.env.example) to `.env.local` at the repo root and set `COINGECKO_API_KEY` for Analyst access. Never commit that file or prefix the key with `VITE_`. Jupiter uses keyless quote-only access by default.

```sh
cd app
pnpm install --frozen-lockfile
pnpm dev
```

Vite serves the app and API middleware. Run `pnpm test`, `pnpm lint`, and `pnpm build` from `app/`. See [background push setup](docs/push-scheduler.md) for server configuration.

## Built for Long Tail

Caraxes Labs built Sounding for [CoinGecko × Superteam Long Tail, Consumer Apps](https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data) in December 2026. We used the same Solana and Vite stack as Preflight. The Watchboard, background alerts, CoinGecko proxy, evidence screens and two-way quote checks are new work for this entry.
