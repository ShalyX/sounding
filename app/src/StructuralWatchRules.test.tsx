import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { StructuralAlertNotice, StructuralWatchSettings } from './StructuralWatchRules'
import type { CarriedStructuralAlert } from './pushClient'
import type { NonPriceWatchRule } from './nonPriceWatchRules'
import type { WatchEntry } from './watchboardModel'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const POOL_A = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'

function makeWatch(overrides: Partial<WatchEntry> = {}): WatchEntry {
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

describe('StructuralWatchSettings and StructuralAlertNotice', () => {
  it('renders active non-price rules, metric controls, and honest 20-rule capacity without faking metric data', () => {
    const rules: NonPriceWatchRule[] = [
      {
        ruleId: `${ACT_MINT}:pool_reserve:${POOL_A}`,
        metric: 'pool_reserve',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I The AI Prophecy',
        poolAddress: POOL_A,
        poolName: 'ACT / SOL',
        direction: 'drop',
        thresholdPct: 20,
        baseline: {
          reserveUsd: 100_000,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: null,
        },
      },
      {
        ruleId: `${ACT_MINT}:holder_concentration:above`,
        metric: 'holder_concentration',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I The AI Prophecy',
        direction: 'above',
        thresholdPct: 60,
        baseline: null,
      },
      {
        ruleId: `${ACT_MINT}:volume_spike`,
        metric: 'volume_spike',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I The AI Prophecy',
        thresholdMultiplier: 3,
      },
    ]

    const html = renderToStaticMarkup(
      <StructuralWatchSettings
        watch={makeWatch()}
        rules={rules}
        totalRuleCount={4}
        maxRules={20}
        onSaveRule={vi.fn()}
        onRemoveRule={vi.fn()}
      />,
    )

    expect(html).toContain('Non-price alert rules')
    expect(html).toContain('4 / 20 rules')
    expect(html).toContain('ACT / SOL')
    expect(html).toContain('Drops ≥20%')
    expect(html).toContain('Top 10 non-pool accounts')
    expect(html).toContain('Above 60%')
    expect(html).toContain('Server records the first complete reading without notifying.')
    expect(html).toContain('Volume spike')
    expect(html).toContain('3x vs 7d UTC avg')
    expect(html).toContain('Pool reserve')
    expect(html).toContain('Holder concentration')
  })

  it('renders carried-forward structural measurements for tap-through alerts without faking missing sides as zero', () => {
    const poolAlert: CarriedStructuralAlert = {
      ruleId: `${ACT_MINT}:pool_reserve:${POOL_A}`,
      metric: 'pool_reserve',
      mint: ACT_MINT,
      symbol: 'ACT',
      name: 'Act I',
      poolAddress: POOL_A,
      poolName: 'ACT / SOL',
      direction: 'drop',
      thresholdPct: 20,
      thresholdMultiplier: null,
      movedPct: -30,
      spikeRatio: null,
      before: {
        value: 100_000,
        unit: 'usd',
        observedAt: '2026-12-09T10:00:00.000Z',
        upstreamUpdatedAt: null,
      },
      after: {
        value: 70_000,
        unit: 'usd',
        observedAt: '2026-12-09T11:59:00.000Z',
        upstreamUpdatedAt: '2026-12-09T11:59:00.000Z',
      },
      time: '2026-12-09T11:59:00.000Z',
      observedAt: '2026-12-09T12:00:00.000Z',
      title: 'ACT pool reserve -30.00%',
      body: 'Pool ACT / SOL moved -30.00% ($70,000 vs $100,000, -20% rule).',
    }

    const html = renderToStaticMarkup(<StructuralAlertNotice alert={poolAlert} onDismiss={vi.fn()} />)
    expect(html).toContain('ACT pool reserve -30.00%')
    expect(html).toContain('$100,000')
    expect(html).toContain('$70,000')
    expect(html).toContain('-30.00%')
    expect(html).toContain('ACT / SOL')
    expect(html).toContain('Dismiss')

    const missingBeforeAlert: CarriedStructuralAlert = {
      ...poolAlert,
      metric: 'volume_spike',
      before: null,
      after: {
        value: 4200,
        unit: 'usd',
        observedAt: '2026-12-09T12:00:00.000Z',
        upstreamUpdatedAt: '2026-12-09T00:00:00.000Z',
        label: 'Latest completed daily candle',
      },
      spikeRatio: 4.2,
      thresholdMultiplier: 3,
      title: 'ACT volume 4.20x 7d avg',
      body: null,
    }
    const missingHtml = renderToStaticMarkup(<StructuralAlertNotice alert={missingBeforeAlert} onDismiss={vi.fn()} />)
    expect(missingHtml).toContain('Unavailable')
    expect(missingHtml).toContain('$4,200')
    expect(missingHtml).toContain('4.20x')
  })
})
