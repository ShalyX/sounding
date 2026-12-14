# Sounding — product UX reset

### Reading disclosure (current; supersedes prototype verdict examples below)

Keep the verdict and its reason first. Reuse the existing native caution disclosure below the stamp on shared and saved readings: **How is this determined?** stays closed until requested, wraps at phone widths and supports Enter/Space. Explain Sounding’s rules, not a CoinGecko rating. Link to the README for thresholds. No verdict means no disclosure. Never imply Deep guarantees liquidity or a fill. Test the disclosure without changing the selected trade side, requesting a quote or moving focus.

**Historical review gate (superseded by Open Watch):** The Rip’s price/liquidity contrast is an available visual idea, not approval of the current landing or app composition. Keep tested data and watch logic; redesign the presentation and journey. Compare two materially distinct landing compositions before choosing a replacement. Do not use a chart plus an explanation drawer as the entire landing.

| Surface | First job | Primary interaction | Disclose only when useful |
| --- | --- | --- | --- |
| Landing | Show who Sounding is for, why a price alone is misleading, and what watching gets you | Open Watchboard | Use the chart as visual proof, then demonstrate the watch → change → evidence loop; finish with a clear route to start |
| Watchboard | Scan what moved and add something to watch | Add watch; select a moved row to inspect it | One refresh control; mint, source metadata, threshold settings, reset and remove in their proper contexts, not in the main reading hierarchy |
| Change | Understand what moved and how far | Inspect evidence | Show one headline delta and baseline/latest comparison; source and check times in details, unless freshness affects the conclusion |
| Evidence | Compare where liquidity sits and how concentrated holdings are | Inspect a source if needed | Distinct sections and per-source retry; keep limitations next to the numbers they qualify, not repeated throughout the app |

**Visual review:** show clean desktop and mobile captures with the landing scroll sequence and a realistic watch → changed row → evidence journey. Review visual hierarchy, spacing, and the action at each step before building the next surface. Verify the story with a first-time reader when available; passing tests or fitting the viewport is not visual approval.

**Selected: 03 / Open Watch.** The landing example is isolated from saved watches. The live workspace uses the same blue-white and cobalt identity: one ranked list (threshold crossings first), one reading pane on desktop, list → reading → evidence on phones. Add and refresh are workspace actions; threshold, mint, reset, and remove sit in Watch settings. Change is the initial reading, not a second button. One primary action leads to evidence; Back restores focus. Price source times are available in a disclosure; stale and missing states stay visible. No new server requests until the user opens evidence.

**Release gate — automatic watches and push:** A watch must check automatically and users must be able to opt in to browser push that works with the Sounding tab closed. Preserve manual refresh and local watches. Use one notification bell in the shared header. Keep permission, status, and the opt-in action inside its popover, never as extra Watchboard toolbar buttons. Show enabled, denied, unsupported, and unavailable states honestly. A notification identifies the token and opens its price change. Only a fresh threshold crossing sends a notification; repeated observations and stale data must not. Do not claim background delivery until a scheduled server check and real closed-tab delivery have been exercised.

**Interaction polish:** keep the initial hero readable without JS motion; use short one-shot transitions to orient changes. Below-fold landing sections enter once when visible. In-app navigation scrolls only the focused destination into view, without smooth-scroll hijacking. Refresh keeps existing quotes visible and marks the region busy; on first load, use skeletons, not sample prices. Independent evidence skeletons and retries preserve the other leg. All motion respects reduced-motion preferences.

## Active extension — the Sounding decision

Keep Open Watch, the existing header bell, and the watch → change navigation. The historical review hold above applied to the rejected direction, not this approved extension. The user arrives after a price move and wants to know whether a sell at their size is worth preparing. Keep the watch list and reading pane on desktop; use one full-width reading on phones. No new dashboard, landing redesign, or wallet step.

**From Change:** one primary link, **Read the sounding**. Its destination inside the current evidence pane starts with token identity and a short, labeled seven-day price history. Keep **Pools** and **Holders** intact. Put market cap and reported pool reserves side by side with distinct labels; explain that reserves are not executable depth. Below, show mint/freeze authority and other returned checks in plain language. Present unknown separately from an explicit negative, and give each failed source its own retry. Source links and refresh timestamps go in a single disclosure unless freshness limits the decision.

**Trade review:** one editable token amount for a sell into USDC. Do not request a quote until asked. Borrow [Wise’s transfer review](https://wise.com/gb/send-money/) pattern: put what the user spends and what they could receive in the same reading, with minimum received, price impact, and quote freshness immediately below. Borrow the focused list-to-detail rhythm from [Things](https://culturedcode.com/things/) rather than its visual chrome. Keep Sounding’s cobalt action, tabular numerals, and existing type and spacing. Do not silently imply that a Jupiter link preserves the amount or price.

**One primary action per state.** Before review: **Get sell quote**. While loading: preserve the amount, announce progress, and disable duplicate requests. After Deep or Thin: **Continue to Jupiter**, with the first concrete reason and any Thin warning above it. On Refuse or unknown/stale data that blocks review: **Sounding won’t prepare this trade**, followed by the specific reason; show no handoff link, and offer only the relevant next step (edit size or retry). Labels describe this quote and size, never whether a token is safe. A new amount or mint invalidates the decision; recheck before handoff. No mainnet signing inside Sounding.

**Browser gate:** prove a quote that can continue, a refusal that cannot, and stale/no-route/partial data. Check one-column flow at 320 and 390 px and the desktop pane at 1440 px, heading focus on entry, focus return to Change, keyboard review, and no selected token or quote carried across navigation. The button must open the verified external URL only after a valid live decision.

## Review candidates — design history

- **01 / Field Signal:** dark navy instrument, luminous chart and centered masthead; broad beam of attention leading into a product walkthrough. [Linear Insights](https://linear.app/insights): use a clear overview and drill down from a single event, not modular dashboard panels or Linear’s palette.
- **02 / The Dispatch:** lilac/ink cover with an oversized type-led premise and an annotated change report; the scroll reads like a short issue. [Things](https://culturedcode.com/things/features/): use a distinct product object and keep incidental settings tucked away; do not borrow macOS chrome or Things’ branding.
- **03 / Open Watch:** product-first, with a real clickable watchlist in the first frame and a separate price-change/evidence study when a row is selected. This is not the earlier Rip illustration carried forward as a full landing. Neutral blue-white and cobalt, compact typography, change prioritized above quiet watches. [Things](https://culturedcode.com/things/features/) informs the focus on one meaningful list and details on demand.
- All three use a 1200px shell, fluid type, large full-row touch targets, one worked example labeled illustrative, and a shared working-screen study. In that study the mobile path is list → move → evidence; secondary settings and source metadata are disclosures. The desktop path can retain the list beside the detail without duplicating navigation.
- Click-through uses fixtures only. Existing Vite app and source behavior are unchanged until direction selection.

## Prior implementation notes — not a visual acceptance spec

**Previously selected exploration: 03.** The implementation below did not pass product review; it is historical context only. [Reference and comparison studies](study/reset/directions.md).

- **Decide/Learn landing.** A person following small Solana tokens should see that price can rise while liquidity falls. One poster: oversized split headline, full-width paired trace with a marigold annotation, then one action. [Information is Beautiful](https://informationisbeautiful.net/faq) informs the principle: the relationship is the image.
- **System:** ice `#DFF3F7`, ink `#142942`, marigold `#F0B443`, plot blue `#2C62A1`. Syne 800 display and Space Grotesk body. New diverging-path favicon. Rectangular fields, no shadows or automatic motion. Max width 1328px; 18–56px gutters. Stack annotation under the plot on phones.
- **Honesty and accessibility:** solid/dashed lines plus textual labels; no common scale or fabricated timestamps. Label the example as illustrative. “Read the move” opens an inline explanation, focuses the heading, and restores focus on close. No live claims, signing, or links to unfinished surfaces. Browser QA desktop, tablet and phone with font fallback.
- **Next surface:** the Watchboard is a Monitor surface, not a second poster. Design it separately and preserve loading, stale, empty and unavailable states.

## Watchboard · Monitor (first slice)

Carry The Rip’s ice canvas, ink, marigold for a changed state, and direct sans labels. Do not reuse the poster or introduce a dashboard grid. A compact instrument panel: title and refresh up top, one list of watches, one inline selected reading. The user should be able to spot what changed without following a chart. Keep Add watch a single mint input, put sample stories behind an explicit sample action, and label each real quote’s source and check time. Display loading, quiet, data unavailable, stale and changed separately. At 390px controls wrap and each watch has a full-width touch target. Keep the first data slice to public price/mainnet mint resolution; market cap, turnover and pool reserve are not executable depth. Add price threshold changes only when computed from two valid observations. Deep linking may select, never trade. Retain the landing example as illustrative. Verify add, reload, refresh, failed request and recovery at desktop and phone width before expanding into the full decision view.

## Change · Inspect

Show the Change view on demand with “View price change” from the selected Watchboard reading. Display the baseline and latest USD snapshots, local check and upstream observation times, and the result of the existing ± threshold. Repeated source updates do not count as fresh signals; retain historical values during failures. Return focus to the opening control on close. No inference of pool depth and no paid API dependency.

## Sounding reading · Inspect

Open on demand from the selected watch, not on every quote refresh. One question first: where is the liquidity, and how concentrated are the reported holdings? Show up to three ranked pools with reported USD reserves and source links, then the share reported for the returned top holders, with its timestamp and coverage. Reserves are not executable depth; the holder list does not identify beneficial owners. No risk verdict or transaction controls in this slice. Keep pool and holder states independent: unavailable, empty, or failed never displays as zero; show available evidence if only one leg succeeds. Match The Rip’s ice, ink and straight edges. One column at phone width; return focus to the opening control on close.

## Archived rejected proposal — do not implement

**Status: rejected by the user.** The visual direction below is retained as a record, not an implementation spec. Do not build the landing from it or treat the study’s browser checks as approval. Keep the first-commit hold. Preserve the watch → change → decision product flow; start Sounding’s visual identity from scratch. Preflight is not a design reference: no inherited layout, components, type, colors, or motifs. The landing should show a change worth investigating before it shows the detailed reading. Compare three materially different, reference-led hero compositions at desktop and mobile before selecting a replacement. Never present invented study values as a mainnet capture.

**Archived proposal: the sounding ticket.** Sounding is Caraxes Labs' entry to the Long Tail hackathon (Consumer Apps track, CoinGecko API × Superteam). [HACK.md](HACK.md) owns the product and event brief. The notes below describe the rejected attempt to inherit [Preflight's visual system](../solana-perps-prediction-hackathon/design.md).

## Product and audience

Sounding is for people who want to touch the long tail of Solana — small-cap tokens, new pools, tokenized assets — without gambling blind. The user's real question is never "what is the price"; it is **"can I act here, and what exactly would the action look like?"** Let a new visitor — including someone new to crypto — learn the product without connecting a wallet; do not make an experienced user read a tutorial to reach the Watchboard. The desired feeling is **calm, exact, and legible**: reading a marked-up nautical log entry and a sounding ticket, not a trading terminal or a risk-badged screener. The product earns trust by showing its depth measurement — numbers, sources, and the plain-English meaning of each — never by claiming safety.

**The one idea, in one sentence:** *Watch the tail; when it moves, get a legible "what just changed" ticket; when you want to act, get the full sounding — and the app tells you plainly when the water is too thin to sign.*

### Judging criteria this design must visibly answer (Consumer Apps lens: "could someone new to crypto use it without help?")
- **Usefulness** → the watch loop is personal and sticky; "use it next week" = add your own mints.
- **Coingecko data at work** → every number on a ticket is a Coingecko field; attribution on every data surface; no other data source drives the product.
- **Execution** → judge can run from the README; sample watches are seeded so movement is visible on first open.
- **Solana integration** → all subjects are Solana mints; onchain pool/holder/security data; "Prepare the trade" hands off to a routed Solana swap (Jupiter URL); optional Blink (stretch).
- **Design and demo** → the three tickets (watch row, change ticket, sounding ticket) are the 3-minute story.

## The three artifacts (product grammar)

1. **Watch row** (in the Watchboard ledger) — *the quiet state*: symbol, price, distance to threshold, last checked, and `quiet` or `moved` with what fired and when.
2. **Change ticket** — *the log entry*: "what just changed" as a before/after diff. Timestamp, token, the headline move, two ruled columns (before → after) with the delta marked, the rule that fired (its name, its threshold, the value that crossed it), and one context line. Action: **Sound it**.
3. **Sounding ticket** — *the legible decision*: verdict band on top, then five ruled sections, each a number + plain-English annotation + source link:
   - **What it is** — name, categories, market cap vs two-sided liquidity (the "paper mcap" check, shown honestly).
   - **Real liquidity** — two-sided depth, top pools named by DEX, "absorbs ~$X of a sell without moving price Y%."
   - **Who holds it** — top-10 share, dev/insider flags, with the standing caveat: *accounts, not beneficial owners*.
   - **Security flags** — mint authority, freeze authority, pool age, token score — each shown as stated by the source, with `unknown` kept distinct from `safe`.
   - **How it moved** — 7-day sparkline from real OHLCV, big-move days marked with dates.
   - Action leg: **Prepare the trade** (routed swap handoff) or **Refused — here's why** when the sounding fails.

### Verdict states (three, each with text + color, never color alone)
| Verdict | Meaning | Treatment |
| --- | --- | --- |
| **Deep** | Liquidity and holder profile can absorb a normal-sized trade | action color; "Prepare the trade" enabled |
| **Thin** | Trade-able with care; show the size it can absorb | warning color; enabled with the size bound displayed |
| **Refuse** | A safety-critical flag trips (live mint/freeze authority, extreme concentration, negligible liquidity) | error color; action disabled; reasons listed; still fully inspectable |

The refusal is **advisory and labeled as such**: "Sounding is a decision aid computed from public data. A clean sounding is not a guarantee." No safety claims, ever.

## Composition — one surface at a time

**Landing: Read / Decide.** Left: short editorial headline. Right: one large, annotated **sounding ticket worked example** — a *live-captured* example, timestamped and labeled "Example · mainnet data, captured Dec __", not a fake interactive panel. The ticket shows one thin token with the **Refuse** verdict and its three reasons marked up — the refusal is the more legible artifact and the product's spine. No metric grid, no token art, no ambient glow.
- **Hero:** "Sound the tail before you sign." Body: "The long tail of Solana is where thin pools and quiet holders live. Sounding measures the depth — liquidity, holders, security — and tells you plainly whether you can act." Eyebrow names the audience: *A decision layer for long-tail Solana.* Primary action **Open the watchboard**; secondary text link **Read a worked example** (anchors to the ticket). No wallet or RPC request needed to explain the product. Label **Mainnet · read-only · data by Coingecko API**.
- **Below the fold:** one editorial ledger, "How a sounding reads," under the hero: four full-width ruled rows — **What it is / Real liquidity / Who holds it / How it moved** — each with a short example number on the left and a margin note ("Read in the sounding ticket, section 2"). End with the plain "Mainnet · read-only · not investment advice" band.

**Watchboard: Operate.** A ledger, not a dashboard. Short heading + **Add watch** control (paste a mint or type a symbol; resolution happens live via Coingecko search, with the resolved name/mint shown before the watch is committed) + refresh control with the poll interval and **last checked** label. One chronological ruled list; each row keeps its title on its own line at phone width. One pale inset **change ticket** below the list carries the selected watch's state: `quiet` (last check, distance to threshold, no invented movement) or `moved` (the log entry). Selecting a watch moves focus to the ticket. No second selector, no fake rows on API failure — a failed refresh shows the error, keeps the last good data visibly labeled stale, and offers retry.
- **Sample watches:** three seeded watches (chosen at build time for real, recent movement in the long tail) so a judge sees the product working on first open; each labeled **Sample**.

**Sounding ticket: Inspect.** Opened from a watch row ("Sound it") or deep link. Leads with the **verdict band** — the plain-English answer first ("Refuse: top-10 accounts hold 61% of supply; a $500 sell moves this pool ~18%"). Then the five ruled sections in the order above, compact numerals, tabular figures, each with its annotation and a small **source** link (Coingecko coin/pool page). One closed-by-default **Full reading** disclosure holds raw values, endpoint names, capture timestamp, and the "computed by Sounding" statement; nothing safety-critical lives behind it. The action leg sits at the bottom: **Prepare the trade** (builds a routed-swap handoff URL with the entered size, opens it; labeled *leaves Sounding*) or, in Refuse, the disabled button with its reasons. No wallet connection is required anywhere in the MVP; signing is explicitly out of scope on mainnet.

**States and empty screens.**
- *No watches yet:* prompt to add one or open a sample; no fake ledger.
- *Watch, quiet:* distance-to-threshold line; last checked; "nothing to report" said plainly.
- *Watch, moved:* the change ticket; **Dismiss** clears it, **Adjust threshold** keeps the watch with a new trip point.
- *Sounding, partial data:* any section whose data the current API tier can't return shows **"Not available on this data plan"** in the section's own space — never blank, never a guessed number.
- *API failure:* error named (rate limit vs network), last data labeled stale with its timestamp, retry offered.

## Visual system — inherit "the marked-up ticket"

Same paper-and-ink family as Preflight so the two products read as one house: warm stock, charcoal ink, a single deep green reserved for the main action and for **Deep** verdict emphasis. One new artifact type is added to the system: **the log entry** (change ticket) — timestamp-led, ruled, diff-marked — which sets the "what just changed" surface apart from the "what is it" (sounding ticket).

| Semantic token | Value | Use |
| --- | --- | --- |
| `--surface-page` | `#F2F0E6` | Main canvas |
| `--surface-ticket` | `#FAF8EF` | Tickets and the change-ticket inset |
| `--ink` / `--ink-muted` | `#181C17` / `#50584C` | Copy, numbers / captions, source links |
| `--action` / `--on-action` | `#244833` / `#FAF8EF` | Primary button; **Deep** verdict band text |
| `--focus` | `#1B6245` | 2px outline, 3px offset |
| `--line` / `--control-line` | `#D0CEC0` / `#7E8273` | Ruled ledger lines / functional borders |
| `--error` | `#962F22` | **Refuse** verdict, safety-critical flags (always with text) |
| `--warning` | `#774700` | **Thin** verdict, staleness labels |
| `--delta-up` / `--delta-down` | `#244833` / `#962F22` | Tabular diff numerals in the change ticket; never the only state cue |

Contrast targets match Preflight's computed minimums (primary ≥ 13:1, muted ≥ 4.5:1, borders ≥ 3:1); recheck every new verdict band and diff numeral before shipping.

- **Type:** Newsreader (display, optical sizing; italics for editorial emphasis only), Manrope (UI/body), DM Mono (all prices, deltas, timestamps, thresholds). Tabular numerals everywhere two columns of numbers meet. Labels 13–14px sentence case; section headings 20–28px; hero 36–72px at ~1.01.
- **The mark:** a small registration glyph in place of Preflight's diamond — **a fathom line**: a short vertical rule with three depth ticks. Sits by the wordmark in the header; no animation.
- **Spacing:** 4/8/12/16/24/32/48/64px; 1px rules; 4px control, 8px ticket radius. Content max 1120px (narrower than Preflight — the ledger wants to stay close). Mobile gutters 20px, wide 48px.
- **Motion:** two allowed moments — (a) the delta numeral settling into place when a watch trips, ≤250ms, once, and (b) the ticket's verdict band revealing after a user-initiated open. Nothing loops; nothing autoplays; every motion has a reduced-motion equivalent (instant state). A "moved" watch is announced via `aria-live=polite`, not a visual pulse.
- **Copy voice:** direct, specific, no hype. Nautical language is used *sparingly and only where it is literally accurate*: "sounding" (the measurement), "deep/thin" (liquidity verdicts), "the tail" (the product). No "fathoms" as filler, no "chart course" idioms. Numbers always carry units and a timestamp. Say "not investment advice" once, where the action leg appears; say "advisory" on every verdict band.

## Interaction and navigation

Routes: `/` (landing) · `/#watch` (Watchboard) · `/#watch/<mint>` (selected watch + change ticket) · `/#sound/<mint>` (sounding ticket, verdict band first). Deep links preselect but never pre-authorize: an unknown/unresolvable mint shows the resolution failure, not a ticket.
- **Watch persistence:** localStorage — watches, thresholds, dismissed tickets, last snapshots (for deltas), sample flags. A **share link** copies the `#/sound/<mint>` URL. No accounts, no backend, no data leaves the browser except the Coingecko calls via the proxy.
- **Polling:** the client checks watched mints every 60s while visible; hidden tabs pause and catch up on return; every surface that shows freshness carries **last checked HH:MM UTC**. No push exists in the hackathon tier — the product says so, honestly.
- **Thresholds:** per watch, pick one of a small set (price +/−, volume spike vs its own 7-day baseline, liquidity drop, top-10 concentration crossing X%). Each threshold is shown back to the user with its current distance, so a "moved" is always explainable.
- **Wallet/signing:** none in the MVP (mainnet). "Prepare the trade" produces a routed-swap URL for the entered size (Jupiter) and labels that it leaves Sounding. A devnet signing leg is the documented stretch goal and, if built, is the only place a wallet connects — and it cannot touch a Refuse verdict.

### State contracts
| State | Contract |
| --- | --- |
| Loading / refreshing | Reserved space; say what is loading; retain older data only with its timestamp labeled stale and the trip logic disabled on stale data. |
| Empty watchboard | Offer add-or-sample; no invented rows. |
| API failure | Name it (rate limit / network), show last good data stamped, retry; never fall back to mock numbers silently. |
| Unresolvable mint | Say what was tried (search, contract lookup) and how to add the watch by symbol instead. |
| Moved / quiet | Both are states of the same watch; "quiet" says so and shows distance to threshold — never a blank ticket. |
| Refused sounding | Action disabled with its reasons listed; the ticket stays fully readable; "advisory" label present. |

Keyboard/focus/reduced-motion baseline as in Preflight: visible focus, focus moves to the ticket heading on selection, Tab wraps within open controls, 44px targets, no state encoded by color alone.

## Data legs (what each API tier can show — design degrades honestly)

- **Public (no key):** coin detail incl. Solana mints, tickers, market data, OHLCV → *What it is* + *How it moved* sections and price/volume watches work today.
- **Analyst (claimed, via Vercel proxy):** onchain token info (authorities, GT score), top pools by token, top holders, new pools, WebSocket → *Real liquidity*, *Who holds it*, *Security flags* and holder/volume watches.
- **Component contract:** every sounding section declares its required leg; when the leg is absent the section renders its "Not available on this data plan" state. This is a designed surface, not an error.

## References and what each teaches
1. **[Mercury, via Landdding](https://landdding.com/):** a concrete product artifact (here: the refused sounding ticket) does the explaining next to the main action. Borrow the single-artifact hero; not its centered composition, onboarding forms, or dashboard.
2. **[Wise](https://wise.com/):** the split between what is displayed and what you actually receive — our version is *verdict vs. size bound* ("Thin: absorbs ~$400; a $2k sell moves it 9%") plus one action color. Not its lime or pills.
3. **A nautical log / dispatch ledger (concept, not a site):** timestamp-led ruled rows, one event per line, the diff marked in place. Borrow the rhythm for change tickets; our warm-paper system already is the log's paper. Not: any vintage typography beyond Newsreader.
- [60fps.design](https://60fps.design/) for the watch/add-wallet-free mobile states; [Godly](https://godly.website/) and [GetLayers](https://getlayers.ai/) reserved for the hero study if the composition needs a second look.

## Rollout (one surface at a time, each gated in a real browser)
1. **Scaffold:** Vite app mirroring Preflight's `app/` (pnpm, TS, oxlint, tests) + `api/` Vercel proxy with key in env only; `env.example` committed, key never.
2. **Hero study:** standalone ticket+headline study at 1440/390 before app code; settle the Refuse-example ticket's composition.
3. **Landing** (hero + "How a sounding reads" ledger) — browser gate: 320/390/768/1024/1440, keyboard, focus, reduced motion, 200% zoom; example stays labeled, no wallet needed; a first-time visitor can say why the ticket refuses before we explain.
4. **Watchboard** (add watch, resolution, samples, quiet/moved rows, persistence, polling + last-checked) — gate: add a real long-tail mint live, reload, state survives; API failure shows the error path.
5. **Change ticket** (trip, diff columns, dismiss/adjust) — gate: force a real trip with a permissive threshold; verify delta numerals and the fired-rule markup.
6. **Sounding ticket** (verdict band, five sections, honest degradation, Full-reading disclosure) — gate: one Deep, one Thin, one Refuse example; block the Analyst endpoint with CDP to verify the "not available" states.
7. **Action leg** (Prepare-the-trade URL + Refuse lockout) — gate: verify the built URL resolves and the refuse state disables it.
8. **Judge package:** README (setup, "How Coingecko API is used", "How Solana is used", 2–4 screenshots), 3-minute demo script, seeded sample watches, `#/sound/<mint>` deep links for the video.

**Scope discipline:** the MVP is landing + watchboard + change ticket + sounding ticket + read-only action leg, on mainnet data via the Vercel proxy, with localStorage personalization. Stretch (only if Dec 13 is clear): devnet signing leg, Solana Actions/Blink share, WebSocket push. The Seeker track stays the fallback only.
## Holder concentration evidence

On the Sounding ticket show the filtered non-pool account share of total supply, with partial coverage next to the percentage and exclusion details in a disclosure. Cross-reference every returned CoinGecko pool address; this does not identify separate token vaults unless CoinGecko labels them. Keep the top-three reserves display. A complete reading below 50% clears the concentration check, 50% to under 80% warns, and 80% or more blocks under Sounding's conservative policy. Partial and unavailable evidence warn, never veto. User alert thresholds remain separate.

Directly below the token name, put one compact Token Sounding verdict stamp with its strongest concise reason. Prefer actual blocks and observed risks over unknowns, and show a checking state before evidence arrives. Allow the reason to wrap on narrow screens rather than clipping it. Keep the detailed reasons below without a second verdict badge. A sell-quote failure never changes this stamp.

Place a secondary share icon beside Refresh evidence. Copy a public live-ticket URL that opens without a saved watch; it carries only the mint, not the sender’s quote, alert settings, or verdict snapshot. Announce “Link copied” and offer a selectable URL if clipboard access fails. Keep Check & open Jupiter as the sole action after a successful recheck; retain explicit confirmation when the quote changes materially.

In each watch’s price-alert settings, place the baseline price and UTC set time directly below the threshold. Put Reset baseline and Remove watch next to each other in one action row below the mint. Leave the app-wide notification switch in the bell. Price pushes name the move, current price, and baseline with its UTC set date. Threshold and opt-in changes do not reset the baseline.

Label OHLCV by available daily candle coverage; do not infer listing age or show a trend for one point. An expired Jupiter quote keeps the stale indicator and switches the action to Refresh quote. Explain the five-minute server check and closed-tab Web Push inside the bell. Preserve the empty Watchboard and its one-click sample action.

## Trade review: both sides
Preserve the verdict and existing sell flow. Pair amounts as in [Jupiter](https://jup.ag/swap); keep one action as in [Uniswap](https://app.uniswap.org/swap), without wallet controls. Use existing ink, blue and wrapping form, with 44px Buying / Selling buttons. Buyers enter USDC and compare estimated tokens, immediate exit USDC and signed difference. Use exact atomic output. No execution or guaranteed fills. Refused tokens stay locked. Start with neither side selected. Lead with the round-trip difference and offer exact values on demand. Group cautions, keep blocks visible. No screening evidence means unavailable. Revoke pending handoffs on any context change. Align brand and bell on phones and maintain a primary heading and keyboard focus at each stage. Hide changed or expired results; test keyboard, narrow layout, refresh and no route.
