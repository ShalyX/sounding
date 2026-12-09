import { useState } from 'react'
import { CoingeckoProxyError, coingeckoClient } from './coingecko'
import type { SoundingTicket } from './types'
import './App.css'

const PLACEHOLDER_TICKET: SoundingTicket = {
  mint: 'ExampleMint1111111111111111111111111111111',
  symbol: 'SAMPLE',
  name: 'Placeholder Sounding Ticket',
  capturedAt: 'Scaffold preview',
  verdict: 'refuse',
  verdictHeadline: 'Refuse: placeholder ticket preview until live Watchboard & Sounding flows are wired.',
  advisoryNotice: 'Sounding is a decision aid computed from public data. A clean sounding is not a guarantee.',
  reasons: [
    'Scaffold example only — connect the /api/coingecko proxy for live mainnet data.',
  ],
  sections: [
    {
      id: 'what_it_is',
      title: 'What it is',
      summary: 'Token metadata & paper market cap check',
      annotation: 'Coingecko Solana contract lookup (/coins/solana/contract/<mint>).',
      metrics: [{ label: 'Source', value: 'Public leg' }],
      leg: { requiredTier: 'public', available: true },
    },
    {
      id: 'real_liquidity',
      title: 'Real liquidity',
      summary: 'Two-sided pool depth & trade-size absorption',
      annotation: 'Degrades honestly to "Not available on this data plan" when the Analyst leg is absent.',
      metrics: [{ label: 'Source', value: 'Analyst leg' }],
      leg: { requiredTier: 'analyst', available: false, unavailableReason: 'Not available on this data plan' },
    },
    {
      id: 'who_holds_it',
      title: 'Who holds it',
      summary: 'Top-10 accounts share (accounts, not beneficial owners)',
      annotation: 'Concentration flags surface directly on the ticket.',
      metrics: [{ label: 'Source', value: 'Analyst leg' }],
      leg: { requiredTier: 'analyst', available: false, unavailableReason: 'Not available on this data plan' },
    },
    {
      id: 'security_flags',
      title: 'Security flags',
      summary: 'Mint authority, freeze authority, pool age',
      annotation: 'Unknown is kept distinct from safe.',
      metrics: [{ label: 'Source', value: 'Analyst leg' }],
      leg: { requiredTier: 'analyst', available: false, unavailableReason: 'Not available on this data plan' },
    },
    {
      id: 'how_it_moved',
      title: 'How it moved',
      summary: '7-day OHLCV trajectory',
      annotation: 'Public OHLCV leg.',
      metrics: [{ label: 'Source', value: 'Public leg' }],
      leg: { requiredTier: 'public', available: true },
    },
  ],
  actionLeg: {
    kind: 'refused',
    label: 'Refused — read-only preview',
    enabled: false,
    reasons: ['Scaffold preview; live routed-swap handoff lands in the Watchboard rollout.'],
    note: 'Not investment advice.',
  },
}

const LEDGER_ROWS = [
  { title: 'What it is', value: 'Contract + mcap check', margin: 'Section 1' },
  { title: 'Real liquidity', value: 'Two-sided DEX depth', margin: 'Section 2' },
  { title: 'Who holds it', value: 'Top-10 accounts share', margin: 'Section 3' },
  { title: 'How it moved', value: '7-day OHLCV range', margin: 'Section 5' },
] as const

function FathomMark() {
  return (
    <svg className="fathom-mark" viewBox="0 0 18 22" fill="none" aria-hidden="true">
      <path d="M5 2V20M5 6H12M5 11H15M5 16H11" stroke="currentColor" strokeWidth="1.75" />
    </svg>
  )
}

type ProxyStatusState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; message: string }
  | { status: 'error'; message: string }

export function App() {
  const [proxyState, setProxyState] = useState<ProxyStatusState>({ status: 'idle' })

  async function handleCheckProxy() {
    setProxyState({ status: 'loading' })
    try {
      const res = await coingeckoClient.ping()
      setProxyState({
        status: 'ok',
        message: `Coingecko proxy reachable: ${res.gecko_says}`,
      })
    } catch (error: unknown) {
      if (error instanceof CoingeckoProxyError) {
        setProxyState({ status: 'error', message: error.userMessage })
        return
      }
      setProxyState({
        status: 'error',
        message: 'Not available — Coingecko proxy is unreachable.',
      })
    }
  }

  return (
    <div className="sounding-shell">
      <header className="sounding-topbar sounding-container">
        <a className="sounding-brand" href="#top">
          <FathomMark />
          <span>Sounding</span>
        </a>
        <p className="sounding-meta">Mainnet · read-only · Data by Coingecko API</p>
      </header>

      <main id="top" className="sounding-container">
        <section className="sounding-hero" aria-labelledby="hero-title">
          <div>
            <p className="sounding-meta sounding-eyebrow">A decision layer for long-tail Solana</p>
            <h1 id="hero-title">
              Sound the tail <em>before you sign.</em>
            </h1>
            <p className="sounding-summary">
              The long tail of Solana is where thin pools and quiet holders live. Sounding measures
              the depth — liquidity, holders, security — and tells you plainly whether you can act.
            </p>
            <div className="sounding-actions">
              <a className="sounding-btn-primary" href="#how-a-sounding-reads">
                Read a worked example <span aria-hidden="true">↓</span>
              </a>
              <button
                type="button"
                className="sounding-btn-secondary"
                onClick={() => void handleCheckProxy()}
                disabled={proxyState.status === 'loading'}
              >
                {proxyState.status === 'loading' ? 'Checking proxy…' : 'Check Coingecko proxy'}
              </button>
            </div>
            {proxyState.status !== 'idle' && proxyState.status !== 'loading' ? (
              <p
                className="proxy-status"
                data-state={proxyState.status}
                role="status"
                aria-live="polite"
              >
                {proxyState.message}
              </p>
            ) : null}
          </div>

          <article className="sounding-ticket" aria-labelledby="ticket-title">
            <div className="ticket-head">
              <div>
                <p className="sounding-meta">Sounding ticket · Scaffold placeholder</p>
                <h2 id="ticket-title">{PLACEHOLDER_TICKET.name}</h2>
              </div>
              <p className="sounding-meta">{PLACEHOLDER_TICKET.symbol}</p>
            </div>

            <div className="verdict-band" data-verdict={PLACEHOLDER_TICKET.verdict}>
              <div className="verdict-kicker">Verdict: {PLACEHOLDER_TICKET.verdict} (advisory)</div>
              <p className="verdict-headline">{PLACEHOLDER_TICKET.verdictHeadline}</p>
            </div>

            <ul className="ticket-sections">
              {PLACEHOLDER_TICKET.sections.map((section) => (
                <li key={section.id} className="ticket-section-row">
                  <div className="ticket-section-top">
                    <strong>{section.title}</strong>
                    <span className="ticket-section-num">
                      {section.leg && !section.leg.available
                        ? 'Not available on this data plan'
                        : section.metrics[0]?.value ?? '—'}
                    </span>
                  </div>
                  <p className="ticket-section-note">{section.summary}</p>
                </li>
              ))}
            </ul>

            <div className="ticket-foot">
              <p className="sounding-meta">{PLACEHOLDER_TICKET.advisoryNotice}</p>
            </div>
          </article>
        </section>

        <section id="how-a-sounding-reads" className="sounding-ledger" aria-labelledby="ledger-title">
          <h2 id="ledger-title">How a sounding reads</h2>
          <div className="ledger-rows">
            {LEDGER_ROWS.map((row) => (
              <div key={row.title} className="ledger-row">
                <strong>{row.title}</strong>
                <span className="sounding-meta">{row.value}</span>
                <span className="sounding-meta">{row.margin}</span>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="sounding-footer sounding-container">
        <p className="sounding-meta">Mainnet · read-only · not investment advice</p>
        <p className="sounding-meta">Data by Coingecko API</p>
      </footer>
    </div>
  )
}

export default App
