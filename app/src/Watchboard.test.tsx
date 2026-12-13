import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Rip } from './Rip'
import { WatchboardView } from './WatchboardView'
import type { WatchEntry } from './watchboardModel'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const KLED_MINT = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'

function makeWatch(overrides: Partial<WatchEntry>): WatchEntry {
  return {
    mint: ACT_MINT,
    coinId: 'act-i-the-ai-prophecy',
    symbol: 'ACT',
    name: 'Act I The AI Prophecy',
    sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
    isSample: false,
    sampleNote: null,
    thresholdPct: 5,
    baseline: {
      priceUsd: 0.01,
      observedAt: '2026-12-09T01:00:00.000Z',
      sourceLabel: 'CoinGecko public API',
      upstreamUpdatedAt: '2026-12-09T00:59:00.000Z',
    },
    latest: {
      priceUsd: 0.01,
      observedAt: '2026-12-09T01:00:00.000Z',
      sourceLabel: 'CoinGecko public API',
      upstreamUpdatedAt: '2026-12-09T00:59:00.000Z',
    },
    observationCount: 1,
    lastCheckedAt: '2026-12-09T01:00:00.000Z',
    lastError: null,
    status: 'quiet',
    movedPct: null,
    dismissedAt: null,
    ...overrides,
  }
}

describe('Watchboard & Rip navigation rendering', () => {
  it('shows an explicitly illustrative comparison and routes visitors to the real Watchboard', () => {
    const html = renderToStaticMarkup(<Rip />)
    expect(html).toContain('See what')
    expect(html).toContain('Illustrative example')
    expect(html).toContain('aria-controls="ow-comparison"')
    expect(html).toContain('Open Watchboard')
    expect(html).toContain('href="#/watch"')
    expect(html).toContain('Watchboard')
  })

  it('renders empty state with mint input and explicit opt-in sample action (no fake rows)', () => {
    const html = renderToStaticMarkup(
      <WatchboardView
        watches={[]}
        selectedMint={null}
        mintInput=""
        addStatus={{ kind: 'idle' }}
        refreshState={{ kind: 'idle', lastCheckedAt: null }}
        onMintInputChange={() => {}}
        onAddMint={() => {}}
        onLoadSamples={() => {}}
        onRefreshAll={() => {}}
        onSelectMint={() => {}}
        onRemoveMint={() => {}}
        onThresholdChange={() => {}}
        onResetBaseline={() => {}}
      />,
    )
    expect(html).toContain('No watches yet')
    expect(html).toContain('href="https://coingecko.com/en/api"')
    expect(html).toContain('Data provided by CoinGecko')
    expect(html).toContain('Load sample watches (ACT, UP, KLED)')
    expect(html).toContain('Solana mint address')
  })

  it('renders quiet, moved, stale, unavailable, error, and retry states without mock fallback', () => {
    const movedWatch = makeWatch({
      status: 'moved',
      observationCount: 2,
      latest: {
        priceUsd: 0.011,
        observedAt: '2026-12-09T01:05:00.000Z',
        sourceLabel: 'CoinGecko public API',
        upstreamUpdatedAt: '2026-12-09T01:04:00.000Z',
      },
      movedPct: 10,
    })
    const staleWatch = makeWatch({
      mint: KLED_MINT,
      symbol: 'KLED',
      name: 'Kled AI',
      status: 'stale',
      lastError: 'Coingecko API rate limit reached. Wait briefly and retry.',
    })
    const unavailableWatch = makeWatch({
      mint: '7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas',
      symbol: 'UP',
      name: 'Unitas',
      status: 'unavailable',
      baseline: null,
      latest: null,
      observationCount: 0,
      lastError: 'USD price not available on CoinGecko.',
    })

    const htmlMoved = renderToStaticMarkup(
      <WatchboardView
        watches={[movedWatch, staleWatch, unavailableWatch]}
        selectedMint={ACT_MINT}
        mintInput=""
        addStatus={{ kind: 'idle' }}
        refreshState={{
          kind: 'error',
          message: 'Coingecko API rate limit reached. Wait briefly and retry.',
          lastCheckedAt: '2026-12-09T01:05:00.000Z',
        }}
        onMintInputChange={() => {}}
        onAddMint={() => {}}
        onLoadSamples={() => {}}
        onRefreshAll={() => {}}
        onSelectMint={() => {}}
        onRemoveMint={() => {}}
        onThresholdChange={() => {}}
        onResetBaseline={() => {}}
      />,
    )

    expect(htmlMoved).toContain('Moved')
    expect(htmlMoved).toContain('+10.00%')
    expect(htmlMoved).toContain('Stale')
    expect(htmlMoved).toContain('Unavailable')
    expect(htmlMoved).toContain('Retry')
    expect(htmlMoved).toContain('CoinGecko public API')
    expect(htmlMoved).toContain('<summary>Watch settings</summary>')
    expect(htmlMoved).toContain('set Dec 9, 01:00 UTC')
    expect(htmlMoved).toMatch(/<div class="ow-watch-actions"><button[^>]*>Reset baseline<\/button><button[^>]*>Remove watch<\/button><\/div>/)
    expect(htmlMoved).toContain('Read the sounding')
    expect(htmlMoved).not.toContain('View price change')
  })
})
