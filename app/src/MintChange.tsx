import { useId, useLayoutEffect, useRef, useState } from 'react'
import { computePctChange, hasNoNewSourceUpdate, type PriceSnapshot, type WatchEntry } from './watchboardModel'
import './mint-change.css'

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 8 })
const timeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })

function Time({ iso }: { iso: string | null }) {
  const timestamp = iso ? Date.parse(iso) : NaN
  return Number.isFinite(timestamp) ? <time dateTime={iso!}>{timeFormat.format(timestamp)} UTC</time> : <>Not reported</>
}

function Snapshot({ label, snapshot }: { label: string; snapshot: PriceSnapshot | null }) {
  return <div className="mc-snapshot">
    <dt>{label}</dt>
    <dd className="mc-price">{snapshot ? dollars.format(snapshot.priceUsd) : 'Unavailable'}</dd>
    {snapshot && <dd><details className="mc-source"><summary>Quote details</summary><div className="mc-times">
      <span>Checked: <Time iso={snapshot.observedAt} /></span>
      <span>Source updated: <Time iso={snapshot.upstreamUpdatedAt} /></span>
      <span>{snapshot.sourceLabel}</span>
    </div></details></dd>}
  </div>
}

export function MintChange({ watch, embedded = false }: { watch: WatchEntry; embedded?: boolean }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => { if (open) heading.current?.focus() }, [open])
  const { baseline, latest, observationCount, status, thresholdPct } = watch
  const repeated = hasNoNewSourceUpdate(watch)
  const pct = baseline && latest && observationCount >= 2 ? computePctChange(baseline.priceUsd, latest.priceUsd) : null
  const qualified = status === 'quiet' || status === 'moved'
  const hit = qualified && !repeated && pct !== null && Math.abs(pct) >= thresholdPct
  const comparison = !qualified ? 'Last known prices — no fresh comparison' : pct === null ? 'Waiting for a second valid check' : repeated ? 'No newer source update yet' : pct === 0 ? 'No price change' : `${pct < 0 ? 'Down' : 'Up'} ${Math.abs(pct).toFixed(2)}%`
  const threshold = !qualified || pct === null || repeated ? `Watch rule: ±${thresholdPct}% from baseline.` : `${hit ? 'Crossed' : 'Did not cross'} the ${thresholdPct}% threshold from baseline.`

  return <div className="mint-change">
    {!embedded && <button ref={trigger} type="button" className="wb-btn wb-btn-secondary" aria-controls={id} aria-expanded={open} onClick={() => { if (open) heading.current?.focus(); else setOpen(true) }}>View price change <span aria-hidden="true">↘</span></button>}
    <section id={id} hidden={!open && !embedded} className="mc-detail" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>{comparison}</h3>
      <p className="mc-rule" data-hit={hit}>{threshold}</p>
      <dl className="mc-snapshots"><Snapshot label="Baseline" snapshot={baseline} /><Snapshot label="Latest available" snapshot={latest} /></dl>
      {!embedded && <button type="button" className="wb-btn wb-btn-secondary" onClick={() => { setOpen(false); trigger.current?.focus() }}>Close change view</button>}
    </section>
  </div>
}
