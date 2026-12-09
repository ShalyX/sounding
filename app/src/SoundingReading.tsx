import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CoingeckoProxyError } from './coingecko'
import { loadHolders, loadPools, type HolderEvidence, type PoolEvidence } from './evidence'
import './sounding-reading.css'

type Reading<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: T; checked: string }
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })

function useEvidence<T>(enabled: boolean, mint: string, load: (mint: string, signal: AbortSignal) => Promise<T>) {
  const [reading, setReading] = useState<Reading<T>>({ state: 'loading' })
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    void load(mint, controller.signal).then((data) => {
      if (!controller.signal.aborted) setReading({ state: 'ready', data, checked: new Date().toISOString() })
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      const restricted = error instanceof CoingeckoProxyError && (error.status === 401 || error.status === 403)
      const message = restricted ? 'This endpoint is not available with the current API access.' : error instanceof CoingeckoProxyError && error.status === 429 ? 'CoinGecko rate limit reached. Try again shortly.' : 'Could not load this reading from CoinGecko.'
      setReading({ state: 'error', message })
    })
    return () => controller.abort()
  }, [enabled, mint, load, attempt])
  return { reading, retry: () => { setReading({ state: 'loading' }); retry(n => n + 1) } }
}

function EvidenceLeg<T>({ title, result, sourceTime, children }: { title: string; result: ReturnType<typeof useEvidence<T>>; sourceTime?: (data: T) => string | null; children: (data: T) => ReactNode }) {
  const { reading } = result
  return <section className="sr-leg" aria-busy={reading.state === 'loading'}>
    <h4>{title}</h4>
    {reading.state === 'loading' ? <div className="ow-skeletons"><span className="ow-sr">Loading {title.toLowerCase()} from CoinGecko…</span><span className="ow-skeleton" aria-hidden="true" /><span className="ow-skeleton" aria-hidden="true" /><span className="ow-skeleton" aria-hidden="true" /></div> : reading.state === 'error' ? <>
      <p role="status">{reading.message}</p>
      <button type="button" className="wb-btn wb-btn-secondary" onClick={result.retry}>Retry {title.toLowerCase()}</button>
    </> : <>{children(reading.data)}<details className="sr-source"><summary>Source details</summary><p className="sr-time">Checked <time dateTime={reading.checked}>{new Date(reading.checked).toLocaleTimeString('en-GB', { timeZone: 'UTC' })} UTC</time></p>{sourceTime && <p className="sr-time">Source updated: {sourceTime(reading.data) ?? 'Not reported'}</p>}</details></>}
  </section>
}

export function EvidenceBody({ mint, symbol, close, id }: { mint: string; symbol: string; close: () => void; id: string }) {
  const pools = useEvidence<PoolEvidence[]>(true, mint, loadPools)
  const holders = useEvidence<HolderEvidence>(true, mint, loadHolders)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { heading.current?.focus() }, [])
  return <section id={id} className="sr-reading" aria-labelledby={`${id}-heading`}>
    <p className="kicker">{symbol} · Solana</p>
    <h3 id={`${id}-heading`} tabIndex={-1} ref={heading}>Pools and holders</h3>
    <div className="sr-evidence">
      <EvidenceLeg title="Pool reserves" result={pools}>{(rows) => <>
        {rows.length ? <ol className="sr-pools">{rows.map((pool, i) => <li key={`${pool.address ?? 'pool'}-${i}`}>
          <span>{pool.address ? <><a href={`https://www.geckoterminal.com/solana/pools/${pool.address}`} target="_blank" rel="noreferrer">{pool.name} ↗</a><small className="sr-address">{pool.address.slice(0, 5)}…{pool.address.slice(-5)}</small></> : pool.name}</span>
          <strong>{pool.reserve === null ? 'Not reported' : pool.reserve > 0 && pool.reserve < 1 ? '<$1' : usd.format(pool.reserve)}</strong>
        </li>)}</ol> : <p>No pools were returned for this mint.</p>}
        <p className="sr-note">Reserves are not executable trade depth.</p>
      </>}</EvidenceLeg>
      <EvidenceLeg title="Holder concentration" result={holders} sourceTime={data => data.updatedAt ? new Date(data.updatedAt).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : null}>{(data) => <>
        {data.count ? <><p className="sr-share">{data.share === null ? 'Share not available' : `${data.share.toFixed(2)}%`}</p><p>Reported for {data.count} of 10 requested top holders.</p><p className="sr-note">Addresses aren’t necessarily distinct owners.</p></> : <p>No holder records were returned for this mint.</p>}
      </>}</EvidenceLeg>
    </div>
    <button className="wb-btn wb-btn-secondary" type="button" onClick={close}>Back to price change</button>
  </section>
}

export function SoundingReading({ mint, symbol }: { mint: string; symbol: string }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  return <div className="sr-wrap">
    <button ref={trigger} className="wb-btn wb-btn-primary" type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { if (open) document.getElementById(`${id}-heading`)?.focus(); else setOpen(true) }}>Open Sounding <span aria-hidden="true">↘</span></button>
    {open ? <EvidenceBody mint={mint} symbol={symbol} id={id} close={() => { setOpen(false); trigger.current?.focus() }} /> : null}
  </div>
}
