import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import type { WatchboardViewProps } from './Watchboard'
import { MintChange } from './MintChange'
import { PushAlertControl } from './PushAlertControl'
import { EvidenceBody } from './SoundingReading'
import { hasNoNewSourceUpdate, SAMPLE_PRESETS, type WatchEntry } from './watchboardModel'
import './workspace.css'

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 7 })
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
const baselineDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const rules = [0.1, 1, 5, 10]

function moved(watch: WatchEntry) { return watch.status === 'moved' && !hasNoNewSourceUpdate(watch) }
function shortState(watch: WatchEntry) {
  if (watch.status === 'stale') return 'Stale'
  if (watch.status === 'unavailable') return 'Unavailable'
  if (watch.status === 'loading') return 'Checking…'
  if (moved(watch)) return 'Moved'
  return 'Watching'
}
function delta(watch: WatchEntry) {
  const value = watch.movedPct
  return (watch.status === 'quiet' || moved(watch)) && !hasNoNewSourceUpdate(watch) && value !== null && Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(2)}%` : null
}

export function WatchboardView(props: WatchboardViewProps) {
  const { watches, selectedMint, mintInput, addStatus, refreshState, headingRef, deepLinkMissingMint, onAddMint, onMintInputChange, onLoadSamples, onRefreshAll, onSelectMint, onResetBaseline, onRemoveMint, onThresholdChange } = props
  const [addOpen, setAddOpen] = useState(false)
  const [stage, setStage] = useState<'list' | 'change' | 'evidence'>(() => selectedMint ? 'change' : 'list')
  const [inspectionMint, setInspectionMint] = useState(selectedMint)
  // The URL is authoritative when a notification or browser history changes the mint.
  if (inspectionMint !== selectedMint) {
    setInspectionMint(selectedMint)
    setStage(selectedMint ? 'change' : 'list')
  }
  const selected = watches.find(w => w.mint === selectedMint)
  const rows = useRef(new Map<string, HTMLButtonElement>())
  const add = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const changeTitle = useRef<HTMLHeadingElement>(null)
  const evidenceButton = useRef<HTMLButtonElement>(null)
  const pendingFocus = useRef<'change' | 'evidence-button' | 'row' | 'add' | null>(null)
  const priorMint = useRef<string | null>(null)
  const lastMint = useRef<string | null>(null)
  const sorted = [...watches].sort((a,b) => Number(moved(b)) - Number(moved(a)))
  const movement = sorted.filter(moved).length
  const samplesLoaded = SAMPLE_PRESETS.every(p => watches.some(w => w.mint === p.mint))
  const checked = refreshState.lastCheckedAt ? Date.parse(refreshState.lastCheckedAt) : NaN
  const visibleStage = selected && selected.mint === inspectionMint ? stage : 'list'
  const baselineAt = Date.parse(selected?.baseline?.observedAt ?? '')
  const refreshing = refreshState.kind === 'loading'

  useLayoutEffect(() => {
    if (addOpen) input.current?.focus()
  }, [addOpen])
  useLayoutEffect(() => {
    const prior = priorMint.current
    priorMint.current = selected?.mint ?? null
    if (!pendingFocus.current && selected && prior !== selected.mint) changeTitle.current?.focus()
    else if (!pendingFocus.current && prior && visibleStage === 'list') rows.current.get(prior)?.focus()
    if (pendingFocus.current === 'change' && selected && lastMint.current === selected.mint) { changeTitle.current?.focus(); pendingFocus.current = null }
    else if (pendingFocus.current === 'evidence-button' && evidenceButton.current) { evidenceButton.current.focus(); pendingFocus.current = null }
    else if (pendingFocus.current === 'row' && visibleStage === 'list') { if (lastMint.current) rows.current.get(lastMint.current)?.focus(); pendingFocus.current = null }
    else if (pendingFocus.current === 'add' && visibleStage === 'list') { add.current?.focus(); pendingFocus.current = null }
  }, [selected, stage, visibleStage])

  return <main className="ow-work" data-stage={visibleStage} aria-labelledby="watchboard-title">
    <header className="ow-work-head"><h1 id="watchboard-title" className="wb-title" tabIndex={-1} ref={headingRef}>Watchboard</h1>
      <div className="ow-work-actions"><button type="button" className="ow-secondary" onClick={onRefreshAll} disabled={!watches.length || refreshState.kind === 'loading'}>{refreshState.kind === 'loading' ? 'Checking…' : 'Refresh prices'}</button><button type="button" ref={add} className="ow-cta" aria-expanded={addOpen} aria-controls="ow-add-watch" onClick={() => setAddOpen(value => !value)}>+ Add watch</button></div>
      <PushAlertControl watches={watches} />
    </header>
    <div className="ow-sr" role="status">{refreshing ? 'Checking prices. Previous quotes remain visible.' : refreshState.kind === 'idle' && Number.isFinite(checked) ? `Price check finished at ${clock.format(checked)} UTC.` : ''}</div>
    <form className="ow-add" id="ow-add-watch" hidden={!addOpen} aria-busy={addStatus.kind === 'loading'} onKeyDown={e => { if (e.key === 'Escape') { setAddOpen(false); add.current?.focus() } }} onSubmit={e => { e.preventDefault(); if (addStatus.kind !== 'loading') onAddMint() }}>
      <label htmlFor="mint-input">Solana mint address</label><div><input id="mint-input" ref={input} value={mintInput} onChange={e => onMintInputChange(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Paste a mint address" /><button type="submit" className="ow-cta" disabled={addStatus.kind === 'loading'}>{addStatus.kind === 'loading' ? 'Checking…' : 'Add token'}</button></div>
      {addStatus.kind === 'error' && <p className="ow-error" role="alert">{addStatus.message} {addStatus.retryable && <button type="button" className="ow-text" onClick={onAddMint}>Retry</button>}</p>}
      {addStatus.kind === 'info' && <p role="status">{addStatus.message}</p>}
      {!!watches.length && !samplesLoaded && <button className="ow-text" type="button" onClick={onLoadSamples} disabled={refreshState.kind === 'loading'}>Load sample watches (ACT, UP, KLED)</button>}
    </form>
    {deepLinkMissingMint && <p className="ow-error" role="status">That token isn’t in your watchlist. Use Add watch to add it.</p>}
    {refreshState.kind === 'error' && <p className="ow-error" role="alert">{refreshState.message} <button type="button" className="ow-text" onClick={onRefreshAll}>Retry</button></p>}
    {!watches.length ? <section className="ow-empty"><h2>No watches yet</h2><p>Add a Solana token or try a few sample watches.</p><button className="ow-secondary" type="button" onClick={onLoadSamples} disabled={refreshState.kind === 'loading'}>Load sample watches (ACT, UP, KLED)</button></section> : <div className="ow-work-grid">
      <section className="ow-board" aria-labelledby="ow-board-title" aria-busy={refreshing}><div className="ow-board-head"><h2 id="ow-board-title">Watched tokens</h2><span>{movement ? `${movement} moved` : `${watches.length} watched`}</span></div>
        <div className="ow-progress" data-active={refreshing} aria-hidden="true" />
        <ul className="ow-list">{sorted.map(w => <li key={w.mint}>
          <button className="ow-row" type="button" data-mint={w.mint} data-hit={moved(w)} aria-current={selected?.mint === w.mint && visibleStage !== 'list' ? 'true' : undefined} ref={node => { if (node) rows.current.set(w.mint, node); else rows.current.delete(w.mint) }} onClick={() => {
            lastMint.current = w.mint
            if (selected?.mint === w.mint && visibleStage === 'change') { changeTitle.current?.focus(); return }
            pendingFocus.current = 'change'; setInspectionMint(w.mint); setStage('change'); onSelectMint(w.mint)
          }}><span className="ow-token" aria-hidden="true">{w.symbol[0]}</span><span className="ow-name"><strong>{w.symbol}</strong><small>{w.name}</small></span><span className="ow-row-reading">{w.status === 'loading' && !w.latest ? <span className="ow-skeleton ow-skeleton--number" aria-hidden="true" /> : <strong>{delta(w) ?? (w.latest ? currency.format(w.latest.priceUsd) : '—')}</strong>}<small>{shortState(w)}</small></span><span aria-hidden="true">›</span></button>
        </li>)}</ul>
      </section>
      <section className="ow-inspect" aria-label="Watch reading">
        {(!selected || visibleStage === 'list') ? <div className="ow-inspect-empty"><h2>{movement ? 'Start with what moved.' : 'Open a watch to inspect it.'}</h2></div> : <>
          <button className="ow-text ow-back" type="button" onClick={() => { lastMint.current = selected.mint; pendingFocus.current = 'row'; onSelectMint(null) }}>← Watchlist</button>
          {visibleStage === 'evidence' ? <EvidenceBody key={`evidence-${selected.mint}`} mint={selected.mint} symbol={selected.symbol} id="ow-evidence" close={() => { pendingFocus.current = 'evidence-button'; setStage('change') }} /> : <Fragment key={`change-${selected.mint}`}>
            <header className="ow-inspect-head ow-arrive"><h2 id="selected-reading-title" tabIndex={-1} ref={changeTitle}>{selected.symbol}</h2><span>{selected.name}</span></header>
            {(selected.status === 'stale' || selected.status === 'unavailable') && <p className="ow-error" role="status">{selected.status === 'stale' ? 'Stale quote. Showing the last known price.' : 'No quote available.'}</p>}
            <MintChange watch={selected} embedded />
            <button className="ow-cta" ref={evidenceButton} type="button" onClick={() => setStage('evidence')}>Read the sounding <span aria-hidden="true">→</span></button>
            <details className="ow-settings"><summary>Watch settings</summary><label htmlFor="ow-threshold">Price threshold</label><select id="ow-threshold" aria-describedby="ow-price-baseline" value={selected.thresholdPct} onChange={e => onThresholdChange(selected.mint, Number(e.target.value))}>{(rules.includes(selected.thresholdPct) ? rules : [...rules,selected.thresholdPct]).map(pct => <option key={pct} value={pct}>±{pct}%</option>)}</select>
              <p className="ow-mint ow-baseline">
                <span id="ow-price-baseline" role="status">{selected.baseline ? <>Baseline: {currency.format(selected.baseline.priceUsd)}{Number.isFinite(baselineAt) && <> (<time dateTime={selected.baseline.observedAt}>{`set ${baselineDay.format(baselineAt)}, ${clock.format(baselineAt)} UTC`}</time>)</>}</> : 'Baseline: waiting for the first price'}</span>

              </p>
              <p className="ow-mint">Mint: <code>{selected.mint}</code></p>
              <div className="ow-watch-actions">
                {selected.baseline && <button className="ow-text" type="button" disabled={!selected.latest || selected.status === 'stale' || selected.status === 'unavailable'} onClick={() => onResetBaseline(selected.mint)}>Reset baseline</button>}
                <button className="ow-text" type="button" onClick={() => { pendingFocus.current = 'add'; setStage('list'); onRemoveMint(selected.mint) }}>Remove watch</button>
              </div>
              {props.renderWatchAlertSettings?.(selected)}
            </details>
          </Fragment>}
        </>}
      </section>
    </div>}
    <footer className="ow-work-foot"><a href="https://coingecko.com/en/api" target="_blank" rel="noreferrer">Data provided by CoinGecko</a>{Number.isFinite(checked) && <span>Last checked <time dateTime={refreshState.lastCheckedAt ?? ''}>{clock.format(checked)} UTC</time></span>}</footer>
  </main>
}
