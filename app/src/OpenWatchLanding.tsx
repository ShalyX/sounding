import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import './open-watch.css'

const examples = [
  { symbol: 'KLED', name: 'Kled AI', move: '+8.2%', before: '$0.01250', after: '$0.01353', hit: true },
  { symbol: 'ACT', name: 'Act I: The AI Prophecy', move: '−0.6%', before: '$0.01200', after: '$0.01193', hit: false },
  { symbol: 'UP', name: 'Unitas', move: '+0.2%', before: '$0.14200', after: '$0.14228', hit: false },
] as const

function WatchExample() {
  const [selected, setSelected] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const rows = useRef<(HTMLButtonElement | null)[]>([])
  useLayoutEffect(() => { if (selected !== null) heading.current?.focus() }, [selected])
  const token = selected === null ? null : examples[selected]
  return <section className="ow-preview" aria-label="Watchboard example">
    <div className="ow-preview-head"><strong>Watchlist</strong><span>Illustrative example</span></div>
    <ul className="ow-list">{examples.map((entry, i) => <li key={entry.symbol}>
      <button className="ow-row" type="button" data-hit={entry.hit} aria-expanded={i === selected} aria-controls="ow-comparison" ref={el => { rows.current[i] = el }} onClick={() => { if (i === selected) heading.current?.focus(); else setSelected(i) }}>
        <span className="ow-token" aria-hidden="true">{entry.symbol[0]}</span>
        <span className="ow-name"><strong>{entry.symbol}</strong><small>{entry.hit ? 'Crossed the 5% threshold' : entry.name}</small></span>
        <span className="ow-move">{entry.move} <span aria-hidden="true">›</span></span>
      </button>
    </li>)}</ul>
    <div className="ow-comparison" id="ow-comparison" hidden={token === null}>
      {token && <><h2 ref={heading} tabIndex={-1}>{token.symbol} · {token.move}</h2><dl><div><dt>Baseline</dt><dd>{token.before}</dd></div><div><dt>Latest</dt><dd>{token.after}</dd></div></dl><button type="button" onClick={() => { if (selected !== null) rows.current[selected]?.focus(); setSelected(null) }}>Close comparison</button></>}
    </div>
  </section>
}

export function OpenWatchLanding({ headingRef, goToWatchboard }: { headingRef: RefObject<HTMLHeadingElement | null>; goToWatchboard: () => void }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!root.current) return
    const pending = new Set(root.current.querySelectorAll('.ow-how, .ow-end'))
    const check = () => {
      for (const section of pending) {
        const rect = section.getBoundingClientRect()
        if (rect.height && rect.bottom > 0 && rect.top < window.innerHeight - 32) {
          section.classList.add('ow-arrive')
          pending.delete(section)
        }
      }
    }
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check)
    check()
    return () => {
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
  }, [])
  const action = (label: string) => <a className="ow-cta" href="#/watch" onClick={event => { if (!(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) { event.preventDefault(); goToWatchboard() } }}>{label}<span aria-hidden="true">↗</span></a>
  return <div className="ow" ref={root}>
    <section className="ow-hero">
      <div><p className="ow-kicker">A watchlist for Solana tokens</p><h1 id="overview-content" tabIndex={-1} ref={headingRef}>See what<br /> moved.</h1><p className="ow-lead">Spot the tokens that crossed your price threshold. Check liquidity and holders before you decide what to do.</p>{action('Open Watchboard')}</div>
      <WatchExample />
    </section>
    <section className="ow-how" aria-labelledby="ow-how-title"><div><p className="ow-kicker">How it works</p><h2 id="ow-how-title">A price move is just the start.</h2></div><ol>
      <li><span>01</span><div><h3>Watch a token</h3><p>Add a Solana token and set a price threshold.</p></div></li>
      <li><span>02</span><div><h3>Check the move</h3><p>Compare the latest quote with your saved baseline.</p></div></li>
      <li><span>03</span><div><h3>Look at the evidence</h3><p>See pool reserves and how concentrated the top holdings are.</p></div></li>
    </ol></section>
    <section className="ow-end" aria-label="Get started"><h2>What are you watching?</h2>{action('Open Watchboard')}</section>
  </div>
}
