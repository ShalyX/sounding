import { CANONICAL_SOLANA_USDC_MINT as usd, DEFAULT_MAX_QUOTE_AGE_MS, isValidAtomicAmount } from '../../api/_lib/decisionPolicy'
import { DEFAULT_SLIPPAGE_BPS, formatAtomicAmount } from './soundingDecision'

export async function roundTrip(mint: string, spend: string, signal: AbortSignal, get = fetch) {
  async function leg(inputMint: string, outputMint: string, amount: string) {
    const entry = inputMint === usd
    const query = new URLSearchParams({ inputMint, outputMint, amount, slippageBps: String(DEFAULT_SLIPPAGE_BPS) })
    if (entry) query.set('side', 'buy')
    const response = await get(`/api/jupiter?${query}`, { signal, cache: 'no-store' })
    const data = await response.json()
    if (data?.status === 'no_route') {
      throw new Error(entry ? 'No entry route for this amount.' : 'No exit route for the estimated tokens. Try a smaller amount.')
    }
    if (response.status === 429) throw new Error('Jupiter is busy. Try again shortly.')
    if (!response.ok || !data?.ok || !data.quoteOnly || data.swapMode !== 'ExactIn' ||
      data.inputMint !== inputMint || data.outputMint !== outputMint || data.requestedAmountAtomic !== amount ||
      !isValidAtomicAmount(data.output?.amountAtomic) || !Number.isFinite(Date.parse(data.fetchedAt))) {
      throw new Error(`Could not verify the ${entry ? 'entry' : 'exit'} quote. Try again.`)
    }
    return { amount: data.output.amountAtomic as string, time: Date.parse(data.fetchedAt) }
  }
  const entry = await leg(usd, mint, spend)
  signal.throwIfAborted()
  const exit = await leg(mint, usd, entry.amount)
  const expires = Math.min(entry.time, exit.time) + DEFAULT_MAX_QUOTE_AGE_MS
  if (expires <= Date.now()) throw new Error('Quote expired. Check both prices again.')
  const delta = BigInt(exit.amount) - BigInt(spend)
  const sign = delta < 0n ? '-' : delta > 0n ? '+' : ''
  const difference = sign + formatAtomicAmount(String(delta < 0n ? -delta : delta), 6)
  const percent = (100 * Number(delta) / Number(spend)).toFixed(2)
  return { tokens: entry.amount, back: exit.amount, difference, percent, expires }
}

// Display only. Never round the input to the reverse quote.
export function readableAmount(value: string) {
  const n = Number(value)
  const formatted = new Intl.NumberFormat('en-US', Math.abs(n) >= 1
    ? { maximumFractionDigits: 2 }
    : { maximumSignificantDigits: 4 }).format(n)
  return value.startsWith('+') ? `+${formatted}` : formatted
}
