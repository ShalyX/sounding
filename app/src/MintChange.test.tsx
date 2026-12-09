import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MintChange } from './MintChange'
import type { WatchEntry } from './watchboardModel'

const baseline = { priceUsd: 1, observedAt: '2026-12-08T10:10:00Z', upstreamUpdatedAt: '2026-12-08T10:09:00Z', sourceLabel: 'CoinGecko Pro' }
const latest = { ...baseline, priceUsd: 0.87, observedAt: '2026-12-08T10:13:00Z', upstreamUpdatedAt: '2026-12-08T10:12:00Z' }
const watch: WatchEntry = { mint: 'test', coinId: null, symbol: 'TEST', name: 'Test', sourceUrl: null, isSample: false, sampleNote: null, baseline, latest, thresholdPct: 5, observationCount: 2, status: 'moved', movedPct: -13, lastCheckedAt: null, lastError: null, dismissedAt: null }
const render = (patch: Partial<WatchEntry> = {}) => renderToStaticMarkup(<MintChange watch={{ ...watch, ...patch }} />)

describe('change reading', () => {
  it('explains a downward threshold crossing and preserves both source times', () => {
    const html = render()
    expect(html).toContain('Down 13.00%')
    expect(html).toContain('Crossed the 5% threshold')
    expect(html).toContain(baseline.upstreamUpdatedAt)
    expect(html).toContain(latest.upstreamUpdatedAt)
  })
  it('does not treat a repeat of the same upstream quote as a new reading', () => {
    expect(render({ latest: { ...latest, upstreamUpdatedAt: baseline.upstreamUpdatedAt } })).toContain('No newer source update yet')
  })
  it('keeps historical prices but does not claim a fresh crossing after failure', () => {
    const html = render({ status: 'stale' })
    expect(html).toContain('Last known prices')
    expect(html).not.toContain('Crossed the')
    expect(html).toContain('$0.87')
  })
})
