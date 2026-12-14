# Sounding | A 75-second walkthrough

[Open Sounding](https://sounding-chi.vercel.app/) · [KLED live reading](https://sounding-chi.vercel.app/#/watch/1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm/ticket) · [Setup and screenshots](../README.md)

**Would you buy a token just because it moved?** Follow one KLED watch from a saved price to a notification, then decide whether the evidence warrants a closer look.

## Follow the demo

| Time | What to look for |
| --- | --- |
| 0:00–0:10 | Open Watchboard. KLED is on the list even if you don’t own it. |
| 0:10–0:18 | Check the saved baseline and close the tab. The demo uses a **0.1% alert threshold for capture**. New watches default to ±5%. |
| 0:18–0:25 | A scheduled browser notification reports a 0.59% drop from the saved baseline. |
| 0:25–0:45 | A later check shows KLED down 2.55% from that baseline. **Read the sounding** shows **Thin** because the honeypot check was unavailable. Reported pool reserves don’t guarantee a sale. |
| 0:45–0:57 | The top ten non-pool accounts held 23.60% of supply. In a separate **Buying** check, 100 USDC quoted 8,017.77 KLED. The immediate return estimate was **98.80 USDC** before network fees. Neither trade was placed. |
| 0:57–1:15 | The bell controls background alerts. Use **Add watch** to follow another Solana token. No account or wallet required. |

## Compare two token readings

1. Load the sample watches, choose KLED and open **Read the sounding**. Expand **How is this determined?** under the verdict. Compare the reason with the evidence below. In the [recorded demo](https://youtu.be/S5i68zhXFCw), the missing honeypot result meant **Thin**, not a detected honeypot.
2. Repeat with UP. In the captured example the reported reserves were below the minimum, so **Refuse** disabled both quote paths. The evidence stayed readable. A warning on another check cannot cancel a block.
3. If a live reading shows **Deep**, all screening checks passed without warnings. A specific sell can still fail its own size or price-impact checks. No particular token is guaranteed to show Deep today.

Live data changes. Use the [December screenshots](../README.md) for comparison and [Sounding’s threshold table](../README.md#how-sounding-classifies-tokens) to check today’s reason. If all screening data is unavailable, retry rather than treating the outage as a verdict.

## Try a decision on the live build

Open [KLED](https://sounding-chi.vercel.app/#/watch/1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm/ticket). The link fetches current evidence without adding anything to your Watchboard. If the reading has changed, follow the reason on screen.

- **Considering a purchase?** Choose **Buying**, enter `100` USDC and select **Check entry & exit**. Compare the immediate sale estimate with what you would spend. Expand **Exact amounts** to see the unrounded values.
- **Already holding it?** Select **Selling**, enter `1000` KLED and choose **Get exit quote**. Check the minimum received and price impact. You can stop there.
- **Still unsure?** Leave the token on watch. Sounding won’t place an order.

For a contrast, [open UP](https://sounding-chi.vercel.app/#/watch/7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas/ticket). On December 12, 2026, reported reserves fell below Sounding’s minimum, so **Refuse** blocked both quote checks. If the underlying data changes, the verdict can change too.

[Data provided by CoinGecko](https://coingecko.com/en/api). Jupiter supplies the size-specific estimates. Quotes are independent observations, not guaranteed fills.
