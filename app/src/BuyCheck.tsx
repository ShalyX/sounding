import { useEffect, useId, useRef, useState } from 'react'
import { decimalAmountToAtomic, formatAtomicAmount } from './soundingDecision'
import { roundTrip, readableAmount } from './roundTrip'

export function BuyCheck({ mint, symbol, decimals }: { mint: string; symbol: string; decimals: number }) {
  const id = useId()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [quote, setQuote] = useState<Awaited<ReturnType<typeof roundTrip>> | null>(null)
  const [stale, setStale] = useState(false)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (!quote) return
    const timer = setTimeout(() => { setQuote(null); setStale(true) }, Math.max(0, quote.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [quote])

  async function check() {
    if (active.current) return
    const parsed = decimalAmountToAtomic(value, 6)
    if (!parsed.ok) return setError('Enter a positive USDC amount with up to six decimals.')
    const controller = new AbortController()
    active.current = controller
    setPending(true); setError(''); setQuote(null); setStale(false)
    try {
      const result = await roundTrip(mint, parsed.atomic, controller.signal)
      if (!controller.signal.aborted) setQuote(result)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error && !(e instanceof TypeError || e instanceof SyntaxError) ? e.message : 'Could not reach Jupiter. Try again.')
    } finally {
      if (!controller.signal.aborted) { active.current = null; setPending(false) }
    }
  }

  return <form className="sr-quote-form" onSubmit={e => { e.preventDefault(); void check() }}>
    <label htmlFor={id}>Spend (USDC)</label>
    <div className="sr-quote-input-row">
      <input id={id} inputMode="decimal" autoComplete="off" value={value} placeholder="Amount in USDC" onChange={e => {
        active.current?.abort(); active.current = null; setPending(false)
        setValue(e.target.value); setQuote(null); setStale(false); setError('')
      }} />
      <button className="ow-cta" disabled={pending}>{pending ? 'Checking…' : stale || quote ? 'Refresh quotes' : 'Check entry & exit'}</button>
    </div>
    {error && <p role="alert" className="ow-error">{error}</p>}
    <div role="status">
      {pending ? 'Checking both routes on Jupiter…' : stale ? 'Quotes expired. Refresh both prices.' : quote ? <>
        <div className="sr-quote-split sr-return">
          <div className="sr-delta">Round-trip difference <b>{readableAmount(quote.difference)} USDC ({quote.percent}%)</b></div>
          <div className="sr-split-cell"><span>Estimated purchase</span><strong>{readableAmount(formatAtomicAmount(quote.tokens, decimals))} {symbol}</strong></div>
          <div className="sr-split-cell"><span>Immediate sale estimate</span><strong>{readableAmount(formatAtomicAmount(quote.back, 6))} USDC</strong></div>
        </div>
        <details className="sr-cautions"><summary>Exact amounts</summary>
          <p>{formatAtomicAmount(quote.tokens, decimals)} {symbol} → {formatAtomicAmount(quote.back, 6)} USDC (difference: {quote.difference} USDC)</p>
        </details>
        <p className="sr-advisory">Two separate Jupiter quotes at current prices. A purchase could change the exit price. Network fees excluded.</p>
      </> : <p className="sr-advisory">See what you could get back if you sold the estimated purchase straight away.</p>}
    </div>
  </form>
}
